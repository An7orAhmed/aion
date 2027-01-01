use std::collections::{BTreeMap, HashMap, HashSet};
use std::rc::Rc;

use crate::ast::*;
use crate::digital::{FAMILIES, Lowering};
use crate::flatten::{Modules, flatten, has_instances, is_digital};
use crate::diagnostic::{Diagnostic, Diagnostics, Span};
use crate::ir::{Fn1, Fn2, Graph, Input, NodeId, Op, TableFn};
use crate::lexer::lex;
use crate::limit::LimitKind;
use crate::model::{Check, DEFAULT_TEMPERATURE, Event, Limit, Model, Param, Range, TableParam};
use crate::parser::Parser;
use crate::vm::{Inputs, Program};

const P_Q: f64 = 1.602176634e-19;
const P_K: f64 = 1.380649e-23;

const UNSUPPORTED_FUNCTIONS: [&str; 7] = [
  "idt",
  "idtmod",
  "transition",
  "slew",
  "laplace_nd",
  "absdelay",
  "white_noise",
];

fn macro_value(name: &str) -> Option<f64> {
  use std::f64::consts::*;
  Some(match name {
    "M_PI" => PI,
    "M_TWO_PI" => TAU,
    "M_PI_2" => FRAC_PI_2,
    "M_PI_4" => FRAC_PI_4,
    "M_1_PI" => FRAC_1_PI,
    "M_2_PI" => FRAC_2_PI,
    "M_E" => E,
    "M_LN2" => LN_2,
    "M_LN10" => LN_10,
    "M_LOG2E" => LOG2_E,
    "M_LOG10E" => LOG10_E,
    "M_SQRT2" => SQRT_2,
    "M_SQRT1_2" => FRAC_1_SQRT_2,
    "P_Q" => P_Q,
    "P_K" => P_K,
    "P_C" => 2.99792458e8,
    "P_H" => 6.62607015e-34,
    "P_EPS0" => 8.8541878128e-12,
    "P_U0" => 1.25663706212e-6,
    "P_CELSIUS0" => 273.15,
    _ => return None,
  })
}

fn unary_function(name: &str) -> Option<Fn1> {
  Some(match name {
    "exp" => Fn1::Exp,
    "ln" => Fn1::Ln,
    "log" => Fn1::Log10,
    "sqrt" => Fn1::Sqrt,
    "abs" => Fn1::Abs,
    "sin" => Fn1::Sin,
    "cos" => Fn1::Cos,
    "tan" => Fn1::Tan,
    "asin" => Fn1::Asin,
    "acos" => Fn1::Acos,
    "atan" => Fn1::Atan,
    "sinh" => Fn1::Sinh,
    "cosh" => Fn1::Cosh,
    "tanh" => Fn1::Tanh,
    "floor" => Fn1::Floor,
    "ceil" => Fn1::Ceil,
    "limexp" => Fn1::Limexp,
    _ => return None,
  })
}

fn binary_function(name: &str) -> Option<Fn2> {
  Some(match name {
    "pow" => Fn2::Pow,
    "min" => Fn2::Min,
    "max" => Fn2::Max,
    "atan2" => Fn2::Atan2,
    "hypot" => Fn2::Hypot,
    _ => return None,
  })
}

fn native_pin_count(module: &Module, ports: usize) -> usize {
  let native = module.attrs.iter().any(|attr| attr.name.name == "kit_native");
  let count = module.attrs.iter().find_map(|attr| match (&attr.name.name[..], &attr.value) {
    ("kit_native_pins", AttrValue::Number(count)) => Some(*count as usize),
    _ => None,
  });
  if native { count.unwrap_or(0).min(ports) } else { 0 }
}

fn attr_map(attrs: &[Attr]) -> BTreeMap<String, AttrValue> {
  attrs
    .iter()
    .map(|attr| (attr.name.name.clone(), attr.value.clone()))
    .collect()
}

pub fn parse(source: &str) -> Result<Vec<Module>, Vec<Diagnostic>> {
  let mut diagnostics = Diagnostics::default();
  let tokens = lex(source, &mut diagnostics);
  let modules = Parser::new(tokens, &mut diagnostics).parse_file();
  if diagnostics.is_empty() {
    Ok(modules)
  } else {
    Err(diagnostics.resolve(source))
  }
}

pub fn compile(source: &str) -> Result<Vec<Model>, Vec<Diagnostic>> {
  compile_with(source, &[])
}

pub fn compile_with(source: &str, library: &[Module]) -> Result<Vec<Model>, Vec<Diagnostic>> {
  let mut diagnostics = Diagnostics::default();
  let tokens = lex(source, &mut diagnostics);
  let modules = Parser::new(tokens, &mut diagnostics).parse_file();
  if modules.is_empty() && diagnostics.is_empty() {
    diagnostics.error("No module found", Span::new(0, 0));
  }
  let mut known: Modules = library.iter().map(|module| (module.name.name.as_str(), module)).collect();
  known.extend(modules.iter().map(|module| (module.name.name.as_str(), module)));
  let mut names = HashSet::new();
  let mut models = Vec::new();
  for module in &modules {
    if !names.insert(module.name.name.as_str()) {
      diagnostics.error(
        format!("Module '{}' is defined twice", module.name.name),
        module.name.span,
      );
      continue;
    }
    let flat = has_instances(module).then(|| flatten(module, &known, &mut diagnostics));
    if let Some(model) = Elaborator::new(&mut diagnostics).module(flat.as_ref().unwrap_or(module)) {
      models.push(model);
    }
  }
  if diagnostics.is_empty() {
    Ok(models)
  } else {
    Err(diagnostics.resolve(source))
  }
}

type NodeSlot = Option<usize>;

struct VoltageBranch {
  a: NodeSlot,
  b: NodeSlot,
  value: NodeId,
  name: String,
}

struct PendingCheck {
  value: NodeId,
  max: NodeId,
  guard: NodeId,
  message: String,
}

struct PendingLimit {
  kind: LimitKind,
  value: NodeId,
  args: Vec<NodeId>,
}

struct Elaborator<'d> {
  graph: Graph,
  diagnostics: &'d mut Diagnostics,
  in_param: bool,
  params: HashMap<String, usize>,
  live: HashSet<String>,
  tables: HashMap<String, usize>,
  nodes: HashMap<String, NodeSlot>,
  vars: HashMap<String, NodeId>,
  guard: Option<NodeId>,
  currents: Vec<NodeId>,
  current_pairs: HashSet<(NodeSlot, NodeSlot)>,
  branches: Vec<VoltageBranch>,
  checks: Vec<PendingCheck>,
  outputs: Vec<(String, NodeId)>,
  charges: Vec<NodeId>,
  limits: Vec<PendingLimit>,
  breakpoints: Vec<(NodeId, NodeId)>,
  bound_steps: Vec<(NodeId, NodeId)>,
}

fn pair_key(a: NodeSlot, b: NodeSlot) -> (NodeSlot, NodeSlot) {
  if a <= b { (a, b) } else { (b, a) }
}

impl<'d> Elaborator<'d> {
  fn new(diagnostics: &'d mut Diagnostics) -> Self {
    Self {
      graph: Graph::default(),
      diagnostics,
      in_param: false,
      params: HashMap::new(),
      live: HashSet::new(),
      tables: HashMap::new(),
      nodes: HashMap::new(),
      vars: HashMap::new(),
      guard: None,
      currents: Vec::new(),
      current_pairs: HashSet::new(),
      branches: Vec::new(),
      checks: Vec::new(),
      outputs: Vec::new(),
      charges: Vec::new(),
      limits: Vec::new(),
      breakpoints: Vec::new(),
      bound_steps: Vec::new(),
    }
  }

  fn error(&mut self, message: impl Into<String>, span: Span) -> NodeId {
    self.diagnostics.error(message, span);
    self.graph.constant(f64::NAN)
  }

  fn zero(&mut self) -> NodeId {
    self.graph.constant(0.0)
  }

  fn module(mut self, module: &Module) -> Option<Model> {
    if is_digital(module) {
      return self.digital_module(module);
    }
    let errors_before = self.diagnostics.len();
    let mut port_names: Vec<&Ident> = Vec::new();
    for port in &module.ports {
      if port_names.iter().any(|known| known.name == port.name) {
        self
          .diagnostics
          .error(format!("Port '{}' is listed twice", port.name), port.span);
      } else {
        port_names.push(port);
      }
    }
    let mut electrical: Vec<&Ident> = Vec::new();
    let mut grounds: HashSet<&str> = HashSet::new();
    let mut var_decls: Vec<(&Ident, Option<&Expr>)> = Vec::new();
    let mut analog: Vec<&Stmt> = Vec::new();
    let mut params: Vec<Param> = Vec::new();
    let mut tables: Vec<TableParam> = Vec::new();
    for item in &module.items {
      match item {
        Item::Ports { names, .. } => {
          for name in names
            .iter()
            .filter(|name| !port_names.iter().any(|port| port.name == name.name))
          {
            self.diagnostics.error(
              format!("'{}' is not in the port list", name.name),
              name.span,
            );
          }
        }
        Item::Nets { discipline, names } => match discipline.name.as_str() {
          "electrical" => electrical.extend(names),
          "ground" => grounds.extend(names.iter().map(|name| name.name.as_str())),
          other => self.diagnostics.error(
            format!("Discipline '{other}' is not supported"),
            discipline.span,
          ),
        },
        Item::Param(decl) => {
          if self.params.contains_key(&decl.name.name) || self.tables.contains_key(&decl.name.name) {
            self.diagnostics.error(
              format!("Parameter '{}' is declared twice", decl.name.name),
              decl.name.span,
            );
            continue;
          }
          let param = self.param(decl);
          if decl.attrs.iter().any(|attr| attr.name.name == "kit_live") {
            self.live.insert(decl.name.name.clone());
          }
          self.params.insert(decl.name.name.clone(), params.len());
          params.push(param);
        }
        Item::Table(decl) => {
          if self.params.contains_key(&decl.name.name) || self.tables.contains_key(&decl.name.name) {
            self.diagnostics.error(
              format!("Parameter '{}' is declared twice", decl.name.name),
              decl.name.span,
            );
            continue;
          }
          let table = self.table_param(decl);
          self.tables.insert(decl.name.name.clone(), tables.len());
          tables.push(table);
        }
        Item::Vars { vars, .. } => {
          var_decls.extend(vars.iter().map(|(name, init)| (name, init.as_ref())))
        }
        Item::Analog(stmt) => analog.push(stmt),
        Item::Instance(instance) => self.diagnostics.error("Instances must be flattened first", instance.name.span),
        Item::Signals { .. } | Item::Assign { .. } | Item::Always(_) | Item::Initial(_) => {}
      }
    }

    let mut ports = Vec::new();
    for port in &port_names {
      if grounds.contains(port.name.as_str()) {
        self
          .diagnostics
          .error(format!("Port '{}' cannot be ground", port.name), port.span);
      } else if !electrical.iter().any(|net| net.name == port.name) {
        self.diagnostics.error(
          format!("Port '{}' needs 'electrical {};'", port.name, port.name),
          port.span,
        );
      }
      self.nodes.insert(port.name.clone(), Some(ports.len()));
      ports.push(port.name.clone());
    }
    let mut internal = Vec::new();
    for net in &electrical {
      if self.nodes.contains_key(&net.name) {
        continue;
      }
      if grounds.contains(net.name.as_str()) {
        self.nodes.insert(net.name.clone(), None);
      } else {
        self
          .nodes
          .insert(net.name.clone(), Some(ports.len() + internal.len()));
        internal.push(net.name.clone());
      }
    }
    for name in grounds {
      self.nodes.entry(name.to_string()).or_insert(None);
    }
    let node_count = ports.len() + internal.len();

    for (name, init) in var_decls {
      if self.params.contains_key(&name.name)
        || self.tables.contains_key(&name.name)
        || self.nodes.contains_key(&name.name)
        || self.vars.contains_key(&name.name)
      {
        self
          .diagnostics
          .error(format!("'{}' is already declared", name.name), name.span);
        continue;
      }
      let value = match init {
        Some(expr) => self.expr(expr),
        None => self.zero(),
      };
      self.vars.insert(name.name.clone(), value);
    }

    let zero = self.zero();
    self.currents = vec![zero; node_count];
    for stmt in analog {
      self.stmt(stmt);
    }
    let native_pins = native_pin_count(module, ports.len());
    for row in 0..native_pins {
      let (current, _) = self.drive_current(row);
      self.currents[row] = self.graph.add(self.currents[row], current);
    }

    if self.diagnostics.len() > errors_before {
      return None;
    }

    let mut rows = std::mem::take(&mut self.currents);
    let branches = std::mem::take(&mut self.branches);
    for (index, branch) in branches.iter().enumerate() {
      let current = self.graph.input(Input::Unknown(node_count + index));
      if let Some(a) = branch.a {
        rows[a] = self.graph.add(rows[a], current);
      }
      if let Some(b) = branch.b {
        rows[b] = self.graph.sub(rows[b], current);
      }
      let high = self.voltage(branch.a);
      let low = self.voltage(branch.b);
      let drop = self.graph.sub(high, low);
      rows.push(self.graph.sub(drop, branch.value));
    }

    let mut corrected = rows.clone();
    for index in 0..self.limits.len() {
      let delta = self.graph.input(Input::LimitDelta(index));
      let mut memo = HashMap::new();
      for (row, &node) in rows.iter().enumerate() {
        let slope = self
          .graph
          .derivative(node, Input::LimitDelta(index), &mut memo);
        if !self.graph.is_zero(slope) {
          let shift = self.graph.mul(slope, delta);
          corrected[row] = self.graph.sub(corrected[row], shift);
        }
      }
    }
    let mut residual_nodes = Vec::new();
    for (row, &node) in corrected.iter().enumerate() {
      if !self.graph.is_zero(node) {
        residual_nodes.push((row, node));
      }
    }
    let mut jacobian_nodes = Vec::new();
    for column in 0..rows.len() {
      let mut memo = HashMap::new();
      for (row, &node) in rows.iter().enumerate() {
        let slope = self
          .graph
          .derivative(node, Input::Unknown(column), &mut memo);
        if !self.graph.is_zero(slope) {
          jacobian_nodes.push((row, column, slope));
        }
      }
    }
    let linear = self.limits.is_empty()
      && jacobian_nodes
        .iter()
        .all(|&(_, _, node)| !self.graph.is_varying(node))
      && self
        .graph
        .is_arithmetic(residual_nodes.iter().map(|&(_, node)| node));

    let mut roots: Vec<NodeId> = residual_nodes.iter().map(|&(_, node)| node).collect();
    roots.extend(jacobian_nodes.iter().map(|&(_, _, node)| node));
    for check in &self.checks {
      roots.extend([check.value, check.max, check.guard]);
    }
    roots.extend(self.outputs.iter().map(|(_, node)| *node));
    roots.extend(&self.charges);
    for &(guard, value) in self.breakpoints.iter().chain(&self.bound_steps) {
      roots.extend([guard, value]);
    }
    let (program, registers) = Program::build(&self.graph, &roots);
    let mut next = registers.into_iter();
    let mut take = || next.next().unwrap();

    let residual = residual_nodes
      .iter()
      .map(|&(row, _)| (row, take()))
      .collect();
    let jacobian = jacobian_nodes
      .iter()
      .map(|&(row, column, _)| (row, column, take()))
      .collect();
    let checks = std::mem::take(&mut self.checks)
      .into_iter()
      .map(|check| Check {
        value: take(),
        max: take(),
        guard: take(),
        message: check.message,
      })
      .collect();
    let outputs = std::mem::take(&mut self.outputs)
      .into_iter()
      .map(|(name, _)| (name, take()))
      .collect();
    let charges = self.charges.iter().map(|_| take()).collect();
    let mut take_event = || Event {
      guard: take(),
      value: take(),
    };
    let breakpoints = self.breakpoints.iter().map(|_| take_event()).collect();
    let bound_steps = self.bound_steps.iter().map(|_| take_event()).collect();

    let mut limit_roots = Vec::new();
    for limit in &self.limits {
      limit_roots.push(limit.value);
      limit_roots.extend(&limit.args);
    }
    let (limit_program, limit_registers) = Program::build(&self.graph, &limit_roots);
    let mut next_limit = limit_registers.into_iter();
    let limits = std::mem::take(&mut self.limits)
      .into_iter()
      .map(|limit| Limit {
        kind: limit.kind,
        value: next_limit.next().unwrap(),
        args: limit
          .args
          .iter()
          .map(|_| next_limit.next().unwrap())
          .collect(),
      })
      .collect();

    let model = Model {
      name: module.name.name.clone(),
      attrs: attr_map(&module.attrs),
      ports,
      internal,
      branches: branches.into_iter().map(|branch| branch.name).collect(),
      params,
      tables,
      program,
      residual,
      jacobian,
      checks,
      outputs,
      charges,
      limit_program,
      limits,
      breakpoints,
      bound_steps,
      linear,
      digital: None,
    };
    if let Err(message) = model.resolve_tables(&[]) {
      self
        .diagnostics
        .error(format!("Default value: {message}"), module.name.span);
      return None;
    }
    if let Err(message) = model.resolve_params(&[], DEFAULT_TEMPERATURE) {
      self
        .diagnostics
        .error(format!("Default value: {message}"), module.name.span);
      return None;
    }
    Some(model)
  }

  fn digital_module(mut self, module: &Module) -> Option<Model> {
    let errors_before = self.diagnostics.len();
    let mut params: Vec<Param> = Vec::new();
    for item in &module.items {
      match item {
        Item::Param(decl) => {
          if self.params.contains_key(&decl.name.name) {
            self.diagnostics.error(format!("Parameter '{}' is declared twice", decl.name.name), decl.name.span);
            continue;
          }
          let param = self.param(decl);
          self.params.insert(decl.name.name.clone(), params.len());
          params.push(param);
        }
        Item::Table(decl) => self.diagnostics.error("Array parameters are not supported in digital modules", decl.name.span),
        _ => {}
      }
    }
    if !self.params.contains_key("family") {
      let attrs = [
        ("desc", AttrValue::Text("Logic family".into())),
        ("kit_options", AttrValue::Text(FAMILIES.iter().map(|family| family.name).collect::<Vec<_>>().join("|"))),
        ("kit_group", AttrValue::Text("advanced".into())),
      ];
      let zero = self.zero();
      let (default, registers) = Program::build(&self.graph, &[zero]);
      self.params.insert("family".into(), params.len());
      params.push(Param {
        name: "family".into(),
        kind: ValueKind::Integer,
        attrs: attrs.into_iter().map(|(name, value)| (name.to_string(), value)).collect(),
        default,
        default_reg: registers[0],
        ranges: vec![Range::Within {
          low: 0.0,
          low_inclusive: true,
          high: (FAMILIES.len() - 1) as f64,
          high_inclusive: true,
        }],
      });
    }
    if self.diagnostics.len() > errors_before {
      return None;
    }
    let mut defaults = vec![f64::NAN; params.len()];
    let mut registers = Vec::new();
    for (index, param) in params.iter().enumerate() {
      param.default.run(&Inputs::new(&[], &defaults), &mut registers);
      defaults[index] = registers[param.default_reg as usize];
    }

    let lowered = Lowering::new(self.diagnostics, &self.params, &defaults).module(module);
    let mut design = lowered.design;
    self.in_param = true;
    let delay_nodes: Vec<NodeId> = lowered.delays.iter().map(|delay| self.expr(delay)).collect();
    self.in_param = false;
    if self.diagnostics.len() > errors_before {
      return None;
    }
    let (delay_program, delay_registers) = Program::build(&self.graph, &delay_nodes);
    design.delay_program = delay_program;
    design.delays = delay_registers;

    let mut residual_nodes = Vec::new();
    let mut jacobian_nodes = Vec::new();
    for (row, pin) in design.pins.iter().enumerate() {
      if pin.direction == Direction::Input {
        continue;
      }
      let (current, conductance) = self.drive_current(row);
      residual_nodes.push((row, current));
      jacobian_nodes.push((row, row, conductance));
    }
    let mut roots: Vec<NodeId> = residual_nodes.iter().map(|&(_, node)| node).collect();
    roots.extend(jacobian_nodes.iter().map(|&(_, _, node)| node));
    let (program, registers) = Program::build(&self.graph, &roots);
    let mut next = registers.into_iter();
    let residual = residual_nodes.iter().map(|&(row, _)| (row, next.next().unwrap())).collect();
    let jacobian = jacobian_nodes.iter().map(|&(row, column, _)| (row, column, next.next().unwrap())).collect();

    let model = Model {
      name: module.name.name.clone(),
      attrs: attr_map(&module.attrs),
      ports: design.pins.iter().map(|pin| pin.name.clone()).collect(),
      internal: Vec::new(),
      branches: Vec::new(),
      params,
      tables: Vec::new(),
      program,
      residual,
      jacobian,
      checks: Vec::new(),
      outputs: Vec::new(),
      charges: Vec::new(),
      limit_program: Program::default(),
      limits: Vec::new(),
      breakpoints: Vec::new(),
      bound_steps: Vec::new(),
      linear: true,
      digital: Some(Rc::new(design)),
    };
    if let Err(message) = model.resolve_params(&[], DEFAULT_TEMPERATURE) {
      self.diagnostics.error(format!("Default value: {message}"), module.name.span);
      return None;
    }
    Some(model)
  }

  fn drive_current(&mut self, row: usize) -> (NodeId, NodeId) {
    let slot = |index: usize| Input::Drive(5 * row + index);
    let from = self.graph.input(slot(0));
    let to = self.graph.input(slot(1));
    let start = self.graph.input(slot(2));
    let end = self.graph.input(slot(3));
    let conductance = self.graph.input(slot(4));
    let time = self.graph.input(Input::Time);
    let elapsed = self.graph.sub(time, start);
    let span = self.graph.sub(end, start);
    let fraction = self.graph.div(elapsed, span);
    let swing = self.graph.sub(to, from);
    let step = self.graph.mul(swing, fraction);
    let ramp = self.graph.add(from, step);
    let done = self.graph.binary(Fn2::Ge, time, end);
    let level = self.graph.select(done, to, ramp);
    let voltage = self.graph.input(Input::Unknown(row));
    let drop = self.graph.sub(voltage, level);
    (self.graph.mul(conductance, drop), conductance)
  }

  fn param(&mut self, decl: &ParamDecl) -> Param {
    self.in_param = true;
    let default = self.expr(&decl.default);
    let mut ranges = Vec::new();
    for range in &decl.ranges {
      match range {
        RangeSpec::From {
          low,
          low_inclusive,
          high,
          high_inclusive,
        } => {
          if let (Some(low), Some(high)) = (self.constant_expr(low), self.constant_expr(high)) {
            ranges.push(Range::Within {
              low,
              low_inclusive: *low_inclusive,
              high,
              high_inclusive: *high_inclusive,
            });
          }
        }
        RangeSpec::Exclude(value) => {
          if let Some(value) = self.constant_expr(value) {
            ranges.push(Range::Exclude(value));
          }
        }
      }
    }
    self.in_param = false;
    let (program, registers) = Program::build(&self.graph, &[default]);
    Param {
      name: decl.name.name.clone(),
      kind: decl.kind,
      attrs: attr_map(&decl.attrs),
      default: program,
      default_reg: registers[0],
      ranges,
    }
  }

  fn table_param(&mut self, decl: &TableDecl) -> TableParam {
    let mut default = Vec::new();
    for value in &decl.values {
      let node = self.expr(value);
      match self.graph.value_of(node) {
        Some(number) => default.push(number),
        None => self
          .diagnostics
          .error("Array values must be constant", value.span),
      }
    }
    TableParam {
      name: decl.name.name.clone(),
      attrs: attr_map(&decl.attrs),
      default,
    }
  }

  fn table_call(&mut self, f: TableFn, name: &str, table: &Expr, x: &Expr, span: Span) -> NodeId {
    let index = match &table.kind {
      ExprKind::Name(table_name) => self.tables.get(table_name).copied(),
      _ => None,
    };
    let Some(index) = index else {
      return self.error(format!("${name} needs an array parameter first"), span);
    };
    let x = self.expr(x);
    self.graph.table(f, index as u32, x)
  }

  fn constant_expr(&mut self, expr: &Expr) -> Option<f64> {
    let node = self.expr(expr);
    let value = self.graph.value_of(node);
    if value.is_none() {
      self
        .diagnostics
        .error("Range bounds must be constant", expr.span);
    }
    value
  }

  fn voltage(&mut self, slot: NodeSlot) -> NodeId {
    match slot {
      Some(index) => self.graph.input(Input::Unknown(index)),
      None => self.zero(),
    }
  }

  fn node(&mut self, name: &Ident) -> Option<NodeSlot> {
    let slot = self.nodes.get(&name.name).copied();
    if slot.is_none() {
      self
        .diagnostics
        .error(format!("Unknown node '{}'", name.name), name.span);
    }
    slot
  }

  fn within_guard(&mut self, condition: NodeId) -> NodeId {
    match self.guard {
      Some(outer) => self.graph.binary(Fn2::And, outer, condition),
      None => condition,
    }
  }

  fn stmt(&mut self, stmt: &Stmt) {
    match stmt {
      Stmt::Empty => {}
      Stmt::Block(body) => body.iter().for_each(|stmt| self.stmt(stmt)),
      Stmt::Assign { target, value } => {
        let Some(&previous) = self.vars.get(&target.name) else {
          self.error(
            format!("'{}' is not a declared variable", target.name),
            target.span,
          );
          return;
        };
        let value = self.expr(value);
        let merged = match self.guard {
          Some(guard) => self.graph.select(guard, value, previous),
          None => value,
        };
        self.vars.insert(target.name.clone(), merged);
      }
      Stmt::Contribute { access, value } => self.contribute(access, value),
      Stmt::If {
        condition,
        then,
        otherwise,
      } => {
        let outer = self.guard;
        let condition = self.expr(condition);
        self.guard = Some(self.within_guard(condition));
        self.stmt(then);
        if let Some(otherwise) = otherwise {
          self.guard = outer;
          let negated = self.graph.unary(Fn1::Not, condition);
          self.guard = Some(self.within_guard(negated));
          self.stmt(otherwise);
        }
        self.guard = outer;
      }
      Stmt::Case { subject, arms } => self.case(subject, arms),
      Stmt::Task { name, args } => self.task(name, args),
      Stmt::Drive { target, .. } => {
        self.error("Use '=' with a plain variable in analog code", target.span());
      }
      Stmt::Delay { delay, .. } => {
        self.error("Delays are only allowed in digital code", delay.span);
      }
      Stmt::Wait { span, .. } => {
        self.error("Events are not supported in analog code yet", *span);
      }
      Stmt::For { condition, .. } => {
        self.error("Loops are only allowed in digital code", condition.span);
      }
      Stmt::Forever(_) => {
        self.error("forever is only allowed in digital code", Span::default());
      }
    }
  }

  fn case(&mut self, subject: &Expr, arms: &[CaseArm]) {
    let outer = self.guard;
    let subject = self.expr(subject);
    let mut remaining = outer;
    let mut fallback = None;
    for arm in arms {
      if arm.labels.is_empty() {
        if fallback.is_some() {
          self
            .diagnostics
            .error("Only one default is allowed", Span::default());
        }
        fallback = Some(&arm.body);
        continue;
      }
      let mut matched = None;
      for label in &arm.labels {
        let label = self.expr(label);
        let equal = self.graph.binary(Fn2::Eq, subject, label);
        matched = Some(match matched {
          Some(previous) => self.graph.binary(Fn2::Or, previous, equal),
          None => equal,
        });
      }
      let matched = matched.unwrap();
      self.guard = remaining;
      self.guard = Some(self.within_guard(matched));
      self.stmt(&arm.body);
      self.guard = remaining;
      let missed = self.graph.unary(Fn1::Not, matched);
      remaining = Some(self.within_guard(missed));
    }
    if let Some(body) = fallback {
      self.guard = remaining;
      self.stmt(body);
    }
    self.guard = outer;
  }

  fn contribute(&mut self, access: &Access, value: &Expr) {
    let nature = access.nature.name.as_str();
    if nature != "I" && nature != "V" {
      self.error(
        format!("Unknown access '{nature}', use I() or V()"),
        access.nature.span,
      );
      return;
    }
    let a = self.node(&access.a);
    let b = match &access.b {
      Some(name) => self.node(name),
      None => Some(None),
    };
    let value = self.expr(value);
    let (Some(a), Some(b)) = (a, b) else { return };
    if a == b {
      self.error("A branch needs two different nodes", access.span);
      return;
    }
    let key = pair_key(a, b);
    let has_voltage = self
      .branches
      .iter()
      .any(|branch| pair_key(branch.a, branch.b) == key);
    if nature == "I" {
      if has_voltage {
        self.error("A branch cannot mix V() and I() contributions", access.span);
        return;
      }
      self.current_pairs.insert(key);
      let value = match self.guard {
        Some(guard) => {
          let zero = self.zero();
          self.graph.select(guard, value, zero)
        }
        None => value,
      };
      if let Some(a) = a {
        self.currents[a] = self.graph.add(self.currents[a], value);
      }
      if let Some(b) = b {
        self.currents[b] = self.graph.sub(self.currents[b], value);
      }
      return;
    }
    if self.guard.is_some() {
      self.error(
        "Conditional V() contributions are not supported yet",
        access.span,
      );
      return;
    }
    if self.current_pairs.contains(&key) {
      self.error("A branch cannot mix V() and I() contributions", access.span);
      return;
    }
    if let Some(index) = self
      .branches
      .iter()
      .position(|branch| branch.a == a && branch.b == b)
    {
      self.branches[index].value = self.graph.add(self.branches[index].value, value);
    } else if let Some(index) = self
      .branches
      .iter()
      .position(|branch| branch.a == b && branch.b == a)
    {
      self.branches[index].value = self.graph.sub(self.branches[index].value, value);
    } else {
      let name = match &access.b {
        Some(other) => format!("V({},{})", access.a.name, other.name),
        None => format!("V({})", access.a.name),
      };
      self.branches.push(VoltageBranch { a, b, value, name });
    }
  }

  fn task(&mut self, name: &Ident, args: &[Expr]) {
    match name.name.as_str() {
      "kit_limit" => {
        let [value, max, message] = args else {
          self.error("Use $kit_limit(value, max, \"message\")", name.span);
          return;
        };
        let ExprKind::Str(message) = &message.kind else {
          self.error("The message must be a string", message.span);
          return;
        };
        let value = self.expr(value);
        let max = self.expr(max);
        let guard = self.guard.unwrap_or_else(|| self.graph.constant(1.0));
        self.checks.push(PendingCheck {
          value,
          max,
          guard,
          message: message.clone(),
        });
      }
      "kit_out" => {
        let [label, value] = args else {
          self.error("Use $kit_out(\"name\", value)", name.span);
          return;
        };
        let ExprKind::Str(label) = &label.kind else {
          self.error("The name must be a string", label.span);
          return;
        };
        let value = self.expr(value);
        let existing = self.outputs.iter().position(|(known, _)| known == label);
        let previous = match existing {
          Some(index) => self.outputs[index].1,
          None => self.zero(),
        };
        let value = match self.guard {
          Some(guard) => self.graph.select(guard, value, previous),
          None => value,
        };
        match existing {
          Some(index) => self.outputs[index].1 = value,
          None => self.outputs.push((label.clone(), value)),
        }
      }
      "bound_step" | "kit_breakpoint" => {
        let [value] = args else {
          self.error(format!("${} takes 1 argument", name.name), name.span);
          return;
        };
        let value = self.expr(value);
        let guard = self.guard.unwrap_or_else(|| self.graph.constant(1.0));
        let target = if name.name == "bound_step" {
          &mut self.bound_steps
        } else {
          &mut self.breakpoints
        };
        target.push((guard, value));
      }
      "strobe" | "display" | "write" | "debug" | "warning" => {}
      other => {
        self.error(format!("${other} is not supported"), name.span);
      }
    }
  }

  fn expr(&mut self, expr: &Expr) -> NodeId {
    match &expr.kind {
      ExprKind::Number(value) => self.graph.constant(*value),
      ExprKind::Str(_) => self.error("Strings are only allowed in system tasks", expr.span),
      ExprKind::Macro(name) => match macro_value(name) {
        Some(value) => self.graph.constant(value),
        None => self.error(format!("Unknown macro `{name}"), expr.span),
      },
      ExprKind::Name(name) => self.name(name, expr.span),
      ExprKind::System { name, args } => self.system(name, args, expr.span),
      ExprKind::Call { name, args } => self.call(name, args),
      ExprKind::Unary(op, inner) => {
        let value = self.expr(inner);
        match op {
          UnaryOp::Plus => value,
          UnaryOp::Neg => self.graph.neg(value),
          UnaryOp::Not => self.graph.unary(Fn1::Not, value),
          UnaryOp::BitNot
          | UnaryOp::ReduceAnd
          | UnaryOp::ReduceOr
          | UnaryOp::ReduceXor
          | UnaryOp::ReduceNand
          | UnaryOp::ReduceNor
          | UnaryOp::ReduceXnor => self.error(
            "Bitwise operators are not supported in analog code",
            expr.span,
          ),
        }
      }
      ExprKind::Binary(op, left, right) => {
        let a = self.expr(left);
        let b = self.expr(right);
        let f = match op {
          BinaryOp::Or => Fn2::Or,
          BinaryOp::And => Fn2::And,
          BinaryOp::Eq => Fn2::Eq,
          BinaryOp::Ne => Fn2::Ne,
          BinaryOp::Lt => Fn2::Lt,
          BinaryOp::Le => Fn2::Le,
          BinaryOp::Gt => Fn2::Gt,
          BinaryOp::Ge => Fn2::Ge,
          BinaryOp::Add => Fn2::Add,
          BinaryOp::Sub => Fn2::Sub,
          BinaryOp::Mul => Fn2::Mul,
          BinaryOp::Div => Fn2::Div,
          BinaryOp::Rem => Fn2::Rem,
          BinaryOp::Pow => Fn2::Pow,
          BinaryOp::BitOr
          | BinaryOp::BitXor
          | BinaryOp::BitXnor
          | BinaryOp::BitAnd
          | BinaryOp::CaseEq
          | BinaryOp::CaseNe
          | BinaryOp::Shl
          | BinaryOp::Shr => {
            return self.error(
              "Bitwise operators are not supported in analog code",
              expr.span,
            );
          }
        };
        self.graph.binary(f, a, b)
      }
      ExprKind::Ternary(condition, yes, no) => {
        let condition = self.expr(condition);
        let yes = self.expr(yes);
        let no = self.expr(no);
        self.graph.select(condition, yes, no)
      }
      ExprKind::Bits { value, .. } => match value.value() {
        Some(number) => self.graph.constant(number as f64),
        None => self.error("x and z values are only allowed in digital code", expr.span),
      },
      ExprKind::Index(..) | ExprKind::Slice(..) | ExprKind::Concat(_) | ExprKind::Repeat(..) => {
        self.error("Bit selects and concatenation are only allowed in digital code", expr.span)
      }
    }
  }

  fn name(&mut self, name: &str, span: Span) -> NodeId {
    if let Some(&value) = self.vars.get(name) {
      return value;
    }
    if let Some(&index) = self.params.get(name) {
      return self.graph.input(Input::Param(index));
    }
    if self.tables.contains_key(name) {
      return self.error(format!("Use $kit_pwl({name}, x) to read an array"), span);
    }
    if name == "inf" {
      return self.graph.constant(f64::INFINITY);
    }
    if self.nodes.contains_key(name) {
      return self.error(format!("Use V({name}) to read a node voltage"), span);
    }
    self.error(format!("Unknown name '{name}'"), span)
  }

  fn system(&mut self, name: &str, args: &[Expr], span: Span) -> NodeId {
    match (name, args) {
      ("temperature", []) => self.graph.input(Input::Temperature),
      ("abstime", []) => self.graph.input(Input::Time),
      ("vt", []) | ("vt", [_]) => {
        let temperature = match args.first() {
          Some(arg) => self.expr(arg),
          None => self.graph.input(Input::Temperature),
        };
        let scale = self.graph.constant(P_K / P_Q);
        self.graph.mul(scale, temperature)
      }
      ("limit", [value]) => self.expr(value),
      ("limit", [value, kind, rest @ ..]) => self.limit(value, kind, rest),
      ("simparam", [key, rest @ ..]) if rest.len() <= 1 => self.simparam(key, rest.first()),
      ("kit_in", [label]) => self.live_input(label),
      ("kit_in", _) => self.error("Use $kit_in(\"name\")", span),
      ("kit_pwl", [table, x]) => self.table_call(TableFn::Value, name, table, x, span),
      ("kit_pwl_next", [table, x]) => self.table_call(TableFn::Next, name, table, x, span),
      ("kit_pwl" | "kit_pwl_next", _) => self.error(format!("${name} takes an array and a value"), span),
      ("temperature" | "abstime" | "vt" | "limit" | "simparam", _) => {
        self.error(format!("Wrong arguments for ${name}"), span)
      }
      _ => self.error(format!("Unknown system function ${name}"), span),
    }
  }

  fn live_input(&mut self, label: &Expr) -> NodeId {
    let ExprKind::Str(name) = &label.kind else {
      return self.error("The name must be a string", label.span);
    };
    match self.params.get(name) {
      Some(&index) if self.live.contains(name) => self.graph.input(Input::Param(index)),
      _ => self.error(format!("$kit_in needs a kit_live parameter named '{name}'"), label.span),
    }
  }

  fn call(&mut self, name: &Ident, args: &[Expr]) -> NodeId {
    let function = name.name.as_str();
    if function == "V" {
      return self.probe(name, args);
    }
    if function == "I" {
      return self.current_probe(name, args);
    }
    if function == "ddt" {
      let [arg] = args else {
        return self.error("'ddt' takes 1 argument", name.span);
      };
      if self.in_param {
        return self.error("Parameters cannot use ddt", name.span);
      }
      let charge = self.expr(arg);
      let index = self.charges.len();
      self.charges.push(charge);
      let coeff = self.graph.input(Input::Coeff);
      let history = self.graph.input(Input::History(index));
      let flow = self.graph.mul(coeff, charge);
      return self.graph.add(flow, history);
    }
    if UNSUPPORTED_FUNCTIONS.contains(&function) {
      return self.error(format!("'{function}' is not supported yet"), name.span);
    }
    if let Some(f) = unary_function(function) {
      let [arg] = args else {
        return self.error(format!("'{function}' takes 1 argument"), name.span);
      };
      let value = self.expr(arg);
      return self.graph.unary(f, value);
    }
    if let Some(f) = binary_function(function) {
      let [a, b] = args else {
        return self.error(format!("'{function}' takes 2 arguments"), name.span);
      };
      let a = self.expr(a);
      let b = self.expr(b);
      return self.graph.binary(f, a, b);
    }
    self.error(format!("Unknown function '{function}'"), name.span)
  }

  fn limit(&mut self, value: &Expr, kind: &Expr, args: &[Expr]) -> NodeId {
    let value = self.expr(value);
    let span = kind.span;
    let ExprKind::Str(kind_name) = &kind.kind else {
      return self.error("The limiter name must be a string", kind.span);
    };
    let Some((kind, arity)) = LimitKind::from_name(kind_name) else {
      return self.error(
        format!("Unknown limiter '{kind_name}', use pnjlim or fetlim"),
        kind.span,
      );
    };
    if args.len() != arity {
      return self.error(format!("'{kind_name}' needs {arity} extra arguments"), span);
    }
    let args: Vec<NodeId> = args.iter().map(|arg| self.expr(arg)).collect();
    if [value]
      .iter()
      .chain(&args)
      .any(|&node| self.uses_limit(node))
    {
      return self.error("$limit cannot be nested", span);
    }
    let index = self.limits.len();
    self.limits.push(PendingLimit { kind, value, args });
    let delta = self.graph.input(Input::LimitDelta(index));
    self.graph.add(value, delta)
  }

  fn uses_limit(&self, root: NodeId) -> bool {
    let mut stack = vec![root];
    let mut seen = HashSet::new();
    while let Some(id) = stack.pop() {
      if !seen.insert(id) {
        continue;
      }
      match self.graph.op(id) {
        Op::Input(Input::LimitDelta(_)) => return true,
        Op::Unary(_, a) | Op::Table(_, _, a) => stack.push(a),
        Op::Binary(_, a, b) => stack.extend([a, b]),
        Op::Select(c, a, b) => stack.extend([c, a, b]),
        Op::Const(_) | Op::Input(_) => {}
      }
    }
    false
  }

  fn simparam(&mut self, key: &Expr, fallback: Option<&Expr>) -> NodeId {
    let ExprKind::Str(key_name) = &key.kind else {
      return self.error("$simparam needs a string name", key.span);
    };
    match key_name.as_str() {
      "gmin" => self.graph.input(Input::Gmin),
      "sourceScaleFactor" => self.graph.input(Input::SourceScale),
      _ => match fallback {
        Some(value) => self.expr(value),
        None => self.error(format!("Unknown simparam '{key_name}'"), key.span),
      },
    }
  }

  fn current_probe(&mut self, name: &Ident, args: &[Expr]) -> NodeId {
    if self.in_param {
      return self.error("Parameters cannot read currents", name.span);
    }
    let mut slots = Vec::new();
    for arg in args {
      let ExprKind::Name(node) = &arg.kind else {
        return self.error("I() takes node names", arg.span);
      };
      let ident = Ident {
        name: node.clone(),
        span: arg.span,
      };
      match self.node(&ident) {
        Some(slot) => slots.push(slot),
        None => return self.graph.constant(f64::NAN),
      }
    }
    let (a, b) = match slots[..] {
      [a] => (a, None),
      [a, b] => (a, b),
      _ => return self.error("I() takes one or two nodes", name.span),
    };
    if a == b {
      return self.error("A branch needs two different nodes", name.span);
    }
    if self.current_pairs.contains(&pair_key(a, b)) {
      return self.error(
        "Current probes need a V() branch, not an I() branch",
        name.span,
      );
    }
    let node_count = self.currents.len();
    let (index, reversed) = match self
      .branches
      .iter()
      .position(|branch| pair_key(branch.a, branch.b) == pair_key(a, b))
    {
      Some(index) => (index, self.branches[index].a != a),
      None => {
        let label = args
          .iter()
          .filter_map(|arg| match &arg.kind {
            ExprKind::Name(node) => Some(node.as_str()),
            _ => None,
          })
          .collect::<Vec<_>>()
          .join(",");
        let value = self.zero();
        self.branches.push(VoltageBranch {
          a,
          b,
          value,
          name: format!("V({label})"),
        });
        (self.branches.len() - 1, false)
      }
    };
    let current = self.graph.input(Input::Unknown(node_count + index));
    if reversed {
      self.graph.neg(current)
    } else {
      current
    }
  }

  fn probe(&mut self, name: &Ident, args: &[Expr]) -> NodeId {
    if self.in_param {
      return self.error("Parameters cannot read node voltages", name.span);
    }
    let mut slots = Vec::new();
    for arg in args {
      let ExprKind::Name(node) = &arg.kind else {
        return self.error("V() takes node names", arg.span);
      };
      let ident = Ident {
        name: node.clone(),
        span: arg.span,
      };
      match self.node(&ident) {
        Some(slot) => slots.push(slot),
        None => return self.graph.constant(f64::NAN),
      }
    }
    match slots[..] {
      [a] => self.voltage(a),
      [a, b] => {
        let high = self.voltage(a);
        let low = self.voltage(b);
        self.graph.sub(high, low)
      }
      _ => self.error("V() takes one or two nodes", name.span),
    }
  }
}
