use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use khdl::Model;
use khdl::units::parse_si;
use khdl::vm::{Inputs, Plan, Program, Reg, Registers};

use crate::library::Library;
use crate::netlist::{GROUND_NET, InstanceSpec, Netlist, ParamValue};

#[derive(Clone)]
pub struct Device {
  pub name: String,
  pub model: Rc<Model>,
  pub params: Vec<f64>,
  pub tables: Vec<Vec<f64>>,
  pub map: Vec<Option<usize>>,
  pub charge_offset: usize,
  pub limit_offset: usize,
  pub drive_offset: usize,
  pub firmware: Option<Rc<crate::mcu::Firmware>>,
  pub native_outputs: usize,
  pub program: Program,
  pub limit_program: Program,
  pub plans: Plans,
}

#[derive(Clone, Default)]
pub struct Plans {
  pub solve: Plan,
  pub probe: Plan,
  pub events: Plan,
  pub limits: Plan,
}

impl Device {
  pub fn specialize(&mut self, temperature: f64) {
    self.program = self.model.program.specialize(&self.params, &self.tables, temperature);
    self.limit_program = self.model.limit_program.specialize(&self.params, &self.tables, temperature);
    let model = &self.model;
    let solve: Vec<Reg> = model
      .residual
      .iter()
      .map(|&(_, reg)| reg)
      .chain(model.jacobian.iter().map(|&(_, _, reg)| reg))
      .collect();
    let probe: Vec<Reg> = model
      .residual
      .iter()
      .map(|&(_, reg)| reg)
      .chain(model.outputs.iter().map(|&(_, reg)| reg))
      .chain(model.charges.iter().copied())
      .chain(model.checks.iter().flat_map(|check| [check.value, check.max, check.guard]))
      .collect();
    let events: Vec<Reg> = model
      .breakpoints
      .iter()
      .chain(&model.bound_steps)
      .flat_map(|event| [event.guard, event.value])
      .collect();
    self.plans = Plans {
      solve: self.program.plan(&solve),
      probe: self.program.plan(&probe),
      events: self.program.plan(&events),
      limits: self.limit_program.full_plan(),
    };
  }
}

#[derive(Clone, Copy, Debug)]
pub struct Env<'a> {
  pub time: f64,
  pub coeff: f64,
  pub history: &'a [f64],
  pub limits: &'a [f64],
  pub drives: &'a [f64],
  pub gmin: f64,
  pub source_scale: f64,
}

impl Env<'_> {
  pub fn dc(time: f64, gmin: f64) -> Env<'static> {
    Env {
      time,
      coeff: 0.0,
      history: &[],
      limits: &[],
      drives: &[],
      gmin,
      source_scale: 1.0,
    }
  }
}

fn window(values: &[f64], offset: usize, count: usize) -> &[f64] {
  values.get(offset..offset + count).unwrap_or(&[])
}

#[derive(Clone)]
pub struct Circuit {
  pub names: Vec<String>,
  pub node_count: usize,
  pub devices: Vec<Device>,
  pub temperature: f64,
  pub charge_count: usize,
  pub limit_count: usize,
  pub drive_count: usize,
}

fn param_value(spec: &InstanceSpec, name: &str, value: &ParamValue) -> Result<f64, String> {
  match value {
    ParamValue::Number(number) => Ok(*number),
    ParamValue::Text(text) => parse_si(text)
      .ok_or_else(|| format!("{}: '{text}' is not a valid value for {name}", spec.name)),
    ParamValue::List(_) => Err(format!("{}: {name} takes a single value", spec.name)),
  }
}

fn list_values(spec: &InstanceSpec, name: &str, value: &ParamValue) -> Result<Vec<f64>, String> {
  match value {
    ParamValue::List(items) => items
      .iter()
      .map(|item| param_value(spec, name, item))
      .collect(),
    ParamValue::Text(text) => text
      .split(|ch: char| ch.is_whitespace() || ch == ',')
      .filter(|part| !part.is_empty())
      .map(|part| param_value(spec, name, &ParamValue::Text(part.to_string())))
      .collect(),
    ParamValue::Number(_) => Err(format!("{}: {name} needs a list of values", spec.name)),
  }
}

impl Circuit {
  pub fn build(netlist: &Netlist, base: &Library, temperature: f64) -> Result<Circuit, String> {
    let mut library = base.clone();
    for source in &netlist.models {
      library.add_source(source).map_err(|errors| {
        let first = &errors[0];
        format!(
          "Model error at {}:{}: {}",
          first.line, first.column, first.message
        )
      })?;
    }

    let mut seen = HashSet::new();
    let mut resolved = Vec::new();
    for spec in &netlist.instances {
      if !seen.insert(spec.name.as_str()) {
        return Err(format!("{}: name is used twice", spec.name));
      }
      let model = library
        .get(&spec.model)
        .ok_or_else(|| format!("{}: unknown model '{}'", spec.name, spec.model))?;
      if spec.nodes.len() != model.ports.len() {
        return Err(format!(
          "{}: needs {} nodes, got {}",
          spec.name,
          model.ports.len(),
          spec.nodes.len()
        ));
      }
      resolved.push((spec, model));
    }

    let mut ground: HashSet<&str> = HashSet::from([GROUND_NET]);
    for (spec, model) in &resolved {
      if model.is_ground() {
        ground.extend(spec.nodes.iter().map(String::as_str));
      }
    }

    let mut names = Vec::new();
    let mut nets: HashMap<&str, usize> = HashMap::new();
    for (spec, _) in &resolved {
      for net in &spec.nodes {
        if !ground.contains(net.as_str()) && !nets.contains_key(net.as_str()) {
          nets.insert(net, names.len());
          names.push(net.clone());
        }
      }
    }

    let mut maps: Vec<Vec<Option<usize>>> = Vec::new();
    for (spec, model) in &resolved {
      let mut map: Vec<Option<usize>> = spec
        .nodes
        .iter()
        .map(|net| nets.get(net.as_str()).copied())
        .collect();
      for node in &model.internal {
        map.push(Some(names.len()));
        names.push(format!("{}.{node}", spec.name));
      }
      maps.push(map);
    }
    let node_count = names.len();
    for ((spec, model), map) in resolved.iter().zip(&mut maps) {
      for branch in &model.branches {
        map.push(Some(names.len()));
        names.push(if model.branches.len() == 1 {
          format!("I({})", spec.name)
        } else {
          format!("I({}.{branch})", spec.name)
        });
      }
    }

    let mut devices = Vec::new();
    let mut charge_count = 0;
    let mut limit_count = 0;
    let mut drive_count = 0;
    for ((spec, model), map) in resolved.into_iter().zip(maps) {
      let (table_specs, scalar_specs): (Vec<_>, Vec<_>) = spec
        .params
        .iter()
        .partition(|(name, _)| model.table_index(name).is_some());
      let overrides = scalar_specs
        .into_iter()
        .map(|(name, value)| Ok((name.clone(), param_value(spec, name, value)?)))
        .collect::<Result<Vec<_>, String>>()?;
      let table_overrides = table_specs
        .into_iter()
        .map(|(name, value)| Ok((name.clone(), list_values(spec, name, value)?)))
        .collect::<Result<Vec<_>, String>>()?;
      let params = model
        .resolve_params(&overrides, temperature)
        .map_err(|message| format!("{}: {message}", spec.name))?;
      let tables = model
        .resolve_tables(&table_overrides)
        .map_err(|message| format!("{}: {message}", spec.name))?;
      if model.residual.is_empty()
        && model.checks.is_empty()
        && model.outputs.is_empty()
        && model.drive_pins() == 0
      {
        continue;
      }
      let firmware = match (&spec.firmware, model.native()) {
        (Some(text), Some(kind)) => crate::mcu::load(kind, text)
          .map_err(|message| format!("{}: firmware {message}", spec.name))?
          .map(Rc::new),
        _ => None,
      };
      let native_outputs = crate::native::output_count(
        model.native(),
        model.native_outputs().len(),
        &|name| model.param_index(name).map_or(0.0, |index| params[index]),
      );
      let mut device = Device {
        name: spec.name.clone(),
        params,
        tables,
        map,
        charge_offset: charge_count,
        limit_offset: limit_count,
        drive_offset: drive_count,
        firmware,
        native_outputs,
        model,
        program: Default::default(),
        limit_program: Default::default(),
        plans: Default::default(),
      };
      device.specialize(temperature);
      drive_count += 5 * device.model.drive_pins();
      charge_count += device.model.charges.len();
      limit_count += device.model.limits.len();
      devices.push(device);
    }

    Ok(Circuit {
      names,
      node_count,
      devices,
      temperature,
      charge_count,
      limit_count,
      drive_count,
    })
  }

  pub fn size(&self) -> usize {
    self.names.len()
  }

  pub fn is_linear(&self) -> bool {
    self.devices.iter().all(|device| device.model.linear)
  }

  pub fn has_limits(&self) -> bool {
    self.limit_count > 0
  }

  fn gather(device: &Device, x: &[f64], local: &mut Vec<f64>) {
    local.clear();
    local.extend(
      device
        .map
        .iter()
        .map(|slot| slot.map_or(0.0, |index| x[index])),
    );
  }

  fn inputs<'a>(
    &self,
    device: &'a Device,
    local: &'a [f64],
    params: &'a [f64],
    env: &Env<'a>,
  ) -> Inputs<'a> {
    let model = &device.model;
    Inputs {
      temperature: self.temperature,
      time: env.time,
      coeff: env.coeff,
      history: window(env.history, device.charge_offset, model.charges.len()),
      limits: window(env.limits, device.limit_offset, model.limits.len()),
      drives: window(env.drives, device.drive_offset, 5 * model.drive_pins()),
      gmin: env.gmin,
      source_scale: env.source_scale,
      tables: &device.tables,
      ..Inputs::new(local, params)
    }
  }

  pub fn evaluate(
    &self,
    device: &Device,
    plan: &Plan,
    x: &[f64],
    env: &Env,
    local: &mut Vec<f64>,
    registers: &mut Registers,
  ) {
    Self::gather(device, x, local);
    let inputs = self.inputs(device, local, &device.params, env);
    device.program.run_plan(plan, &inputs, registers);
  }

  pub fn evaluate_limits(
    &self,
    device: &Device,
    x: &[f64],
    env: &Env,
    local: &mut Vec<f64>,
    registers: &mut Registers,
  ) {
    Self::gather(device, x, local);
    let inputs = self.inputs(device, local, &device.params, env);
    device.limit_program.run_plan(&device.plans.limits, &inputs, registers);
  }
}
