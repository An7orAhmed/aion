use std::collections::BTreeMap;

use serde::Serialize;

use std::rc::Rc;

use crate::ast::{AttrValue, Direction, ValueKind};
use crate::digital::Design;
use crate::limit::LimitKind;
use crate::vm::{Inputs, Program, Reg};

pub const DEFAULT_TEMPERATURE: f64 = 300.15;
pub const DEFAULT_GMIN: f64 = 1e-12;

#[derive(Clone, Debug, PartialEq)]
pub enum Range {
  Within {
    low: f64,
    low_inclusive: bool,
    high: f64,
    high_inclusive: bool,
  },
  Exclude(f64),
}

impl Range {
  pub fn allows(&self, value: f64) -> bool {
    match *self {
      Range::Within {
        low,
        low_inclusive,
        high,
        high_inclusive,
      } => {
        let above = if low_inclusive {
          value >= low
        } else {
          value > low
        };
        let below = if high_inclusive {
          value <= high
        } else {
          value < high
        };
        above && below
      }
      Range::Exclude(excluded) => value != excluded,
    }
  }

  pub fn describe(&self) -> String {
    match *self {
      Range::Within {
        low,
        low_inclusive,
        high,
        high_inclusive,
      } => format!(
        "{}{}, {}{}",
        if low_inclusive { "[" } else { "(" },
        format_bound(low),
        format_bound(high),
        if high_inclusive { "]" } else { ")" }
      ),
      Range::Exclude(excluded) => format!("not {}", format_bound(excluded)),
    }
  }
}

fn format_bound(value: f64) -> String {
  match value {
    f64::INFINITY => "inf".into(),
    f64::NEG_INFINITY => "-inf".into(),
    _ => value.to_string(),
  }
}

#[derive(Clone, Debug)]
pub struct Param {
  pub name: String,
  pub kind: ValueKind,
  pub attrs: BTreeMap<String, AttrValue>,
  pub default: Program,
  pub default_reg: Reg,
  pub ranges: Vec<Range>,
}

#[derive(Clone, Debug)]
pub struct TableParam {
  pub name: String,
  pub attrs: BTreeMap<String, AttrValue>,
  pub default: Vec<f64>,
}

#[derive(Clone, Debug)]
pub struct Check {
  pub value: Reg,
  pub max: Reg,
  pub guard: Reg,
  pub message: String,
}

#[derive(Clone, Copy, Debug)]
pub struct Event {
  pub guard: Reg,
  pub value: Reg,
}

#[derive(Clone, Debug)]
pub struct Limit {
  pub kind: LimitKind,
  pub value: Reg,
  pub args: Vec<Reg>,
}

#[derive(Clone, Debug)]
pub struct Model {
  pub name: String,
  pub attrs: BTreeMap<String, AttrValue>,
  pub ports: Vec<String>,
  pub internal: Vec<String>,
  pub branches: Vec<String>,
  pub params: Vec<Param>,
  pub tables: Vec<TableParam>,
  pub program: Program,
  pub residual: Vec<(usize, Reg)>,
  pub jacobian: Vec<(usize, usize, Reg)>,
  pub checks: Vec<Check>,
  pub outputs: Vec<(String, Reg)>,
  pub charges: Vec<Reg>,
  pub limit_program: Program,
  pub limits: Vec<Limit>,
  pub breakpoints: Vec<Event>,
  pub bound_steps: Vec<Event>,
  pub linear: bool,
  pub digital: Option<Rc<Design>>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParamInfo {
  pub name: String,
  pub kind: &'static str,
  pub default: Option<f64>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub values: Option<Vec<f64>>,
  pub ranges: Vec<String>,
  pub attrs: BTreeMap<String, AttrValue>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
  pub name: String,
  pub attrs: BTreeMap<String, AttrValue>,
  pub ports: Vec<String>,
  pub internal: Vec<String>,
  pub branches: usize,
  pub params: Vec<ParamInfo>,
  pub linear: bool,
  #[serde(skip_serializing_if = "Vec::is_empty")]
  pub outputs: Vec<String>,
}

impl Model {
  pub fn node_count(&self) -> usize {
    self.ports.len() + self.internal.len()
  }

  pub fn unknown_count(&self) -> usize {
    self.node_count() + self.branches.len()
  }

  pub fn is_ground(&self) -> bool {
    self
      .attrs
      .get("kit_ground")
      .is_some_and(|value| match value {
        AttrValue::Number(number) => *number != 0.0,
        AttrValue::Text(text) => !text.is_empty() && text != "0",
      })
  }

  pub fn native(&self) -> Option<&str> {
    match self.attrs.get("kit_native") {
      Some(AttrValue::Text(text)) if !text.is_empty() => Some(text),
      _ => None,
    }
  }

  pub fn native_pins(&self) -> usize {
    match self.attrs.get("kit_native_pins") {
      Some(AttrValue::Number(count)) if self.native().is_some() => (*count as usize).min(self.ports.len()),
      _ => 0,
    }
  }

  pub fn native_outputs(&self) -> Vec<String> {
    match self.attrs.get("kit_native_outputs") {
      Some(AttrValue::Number(count)) if self.native().is_some() => (0..*count as usize).map(|index| format!("c{index}")).collect(),
      _ => Vec::new(),
    }
  }

  pub fn drive_pins(&self) -> usize {
    if self.digital.is_some() { self.ports.len() } else { self.native_pins() }
  }

  pub fn param_index(&self, name: &str) -> Option<usize> {
    self.params.iter().position(|param| param.name == name)
  }

  pub fn table_index(&self, name: &str) -> Option<usize> {
    self.tables.iter().position(|table| table.name == name)
  }

  pub fn resolve_tables(&self, overrides: &[(String, Vec<f64>)]) -> Result<Vec<Vec<f64>>, String> {
    for (name, _) in overrides {
      if self.table_index(name).is_none() {
        return Err(format!("{} has no array parameter '{name}'", self.name));
      }
    }
    self
      .tables
      .iter()
      .map(|table| {
        let values = overrides
          .iter()
          .rev()
          .find(|(name, _)| *name == table.name)
          .map_or(&table.default, |(_, values)| values);
        if values.iter().any(|value| !value.is_finite()) {
          return Err(format!("{} must hold finite numbers", table.name));
        }
        if values.len() % 2 != 0 {
          return Err(format!("{} needs x y pairs", table.name));
        }
        if values.chunks(2).zip(values.chunks(2).skip(1)).any(|(a, b)| b[0] < a[0]) {
          return Err(format!("{} x values must not decrease", table.name));
        }
        Ok(values.clone())
      })
      .collect()
  }

  pub fn resolve_params(
    &self,
    overrides: &[(String, f64)],
    temperature: f64,
  ) -> Result<Vec<f64>, String> {
    for (name, _) in overrides {
      if self.param_index(name).is_none() {
        return Err(format!("{} has no parameter '{name}'", self.name));
      }
    }
    let mut values = vec![f64::NAN; self.params.len()];
    let mut registers = Vec::new();
    for (index, param) in self.params.iter().enumerate() {
      let value = match overrides.iter().rev().find(|(name, _)| *name == param.name) {
        Some(&(_, value)) => value,
        None => {
          let inputs = Inputs {
            temperature,
            ..Inputs::new(&[], &values)
          };
          param.default.run(&inputs, &mut registers);
          registers[param.default_reg as usize]
        }
      };
      if !value.is_finite() {
        return Err(format!("{} must be a finite number", param.name));
      }
      if param.kind == ValueKind::Integer && value.fract() != 0.0 {
        return Err(format!("{} must be an integer", param.name));
      }
      if let Some(range) = param.ranges.iter().find(|range| !range.allows(value)) {
        return Err(format!("{} must be {}", param.name, range.describe()));
      }
      values[index] = value;
    }
    Ok(values)
  }

  pub fn info(&self) -> ModelInfo {
    let defaults = self.resolve_params(&[], DEFAULT_TEMPERATURE).ok();
    ModelInfo {
      name: self.name.clone(),
      attrs: self.attrs.clone(),
      ports: self.ports.clone(),
      internal: self.internal.clone(),
      branches: self.branches.len(),
      params: self
        .params
        .iter()
        .enumerate()
        .map(|(index, param)| ParamInfo {
          name: param.name.clone(),
          kind: match param.kind {
            ValueKind::Real => "real",
            ValueKind::Integer => "integer",
          },
          default: defaults.as_ref().map(|values| values[index]),
          values: None,
          ranges: param.ranges.iter().map(Range::describe).collect(),
          attrs: param.attrs.clone(),
        })
        .chain(self.tables.iter().map(|table| ParamInfo {
          name: table.name.clone(),
          kind: "table",
          default: None,
          values: Some(table.default.clone()),
          ranges: Vec::new(),
          attrs: table.attrs.clone(),
        }))
        .collect(),
      linear: self.linear,
      outputs: self
        .digital
        .iter()
        .flat_map(|design| &design.pins)
        .filter(|pin| pin.direction != Direction::Input)
        .map(|pin| pin.name.clone())
        .chain(self.declared_outputs())
        .collect(),
    }
  }

  fn declared_outputs(&self) -> Vec<String> {
    match self.attrs.get("kit_outputs") {
      Some(AttrValue::Text(names)) => names.split('|').map(str::trim).filter(|name| self.ports.iter().any(|port| port == name)).map(String::from).collect(),
      _ => Vec::new(),
    }
  }
}
