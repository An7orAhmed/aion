use std::ops::Deref;
use std::sync::atomic::{AtomicU64, Ordering};

use crate::ir::{Fn1, Fn2, Graph, Input, NodeId, Op, TableFn};
use crate::model::{DEFAULT_GMIN, DEFAULT_TEMPERATURE};

pub type Reg = u32;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Instr {
  Const(f64),
  Input(Input),
  Unary(Fn1, Reg),
  Binary(Fn2, Reg, Reg),
  Select(Reg, Reg, Reg),
  Table(TableFn, u32, Reg),
}

static STAMPS: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Program {
  code: Vec<Instr>,
  template: Vec<f64>,
  stamp: u64,
}

#[derive(Clone, Debug, Default)]
pub struct Registers {
  stamp: u64,
  values: Vec<f64>,
}

impl Deref for Registers {
  type Target = [f64];

  fn deref(&self) -> &[f64] {
    &self.values
  }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Step {
  Add(Reg, Reg),
  Sub(Reg, Reg),
  Mul(Reg, Reg),
  Div(Reg, Reg),
  Neg(Reg),
  Unknown(usize),
  Select(Reg, Reg, Reg),
  Other(Instr),
}

impl Step {
  fn from(instr: Instr) -> Step {
    match instr {
      Instr::Binary(Fn2::Add, a, b) => Step::Add(a, b),
      Instr::Binary(Fn2::Sub, a, b) => Step::Sub(a, b),
      Instr::Binary(Fn2::Mul, a, b) => Step::Mul(a, b),
      Instr::Binary(Fn2::Div, a, b) => Step::Div(a, b),
      Instr::Unary(Fn1::Neg, a) => Step::Neg(a),
      Instr::Input(Input::Unknown(index)) => Step::Unknown(index),
      Instr::Select(c, a, b) => Step::Select(c, a, b),
      other => Step::Other(other),
    }
  }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Plan {
  steps: Vec<(Reg, Step)>,
}

impl Plan {
  pub fn len(&self) -> usize {
    self.steps.len()
  }

  pub fn is_empty(&self) -> bool {
    self.steps.is_empty()
  }
}

pub struct Inputs<'a> {
  pub unknowns: &'a [f64],
  pub params: &'a [f64],
  pub tables: &'a [Vec<f64>],
  pub temperature: f64,
  pub time: f64,
  pub coeff: f64,
  pub history: &'a [f64],
  pub limits: &'a [f64],
  pub drives: &'a [f64],
  pub gmin: f64,
  pub source_scale: f64,
}

impl<'a> Inputs<'a> {
  pub fn new(unknowns: &'a [f64], params: &'a [f64]) -> Self {
    Self {
      unknowns,
      params,
      tables: &[],
      temperature: DEFAULT_TEMPERATURE,
      time: 0.0,
      coeff: 0.0,
      history: &[],
      limits: &[],
      drives: &[],
      gmin: DEFAULT_GMIN,
      source_scale: 1.0,
    }
  }
}

impl Program {
  pub fn build(graph: &Graph, roots: &[NodeId]) -> (Program, Vec<Reg>) {
    let highest = roots.iter().copied().max().map_or(0, |id| id as usize + 1);
    let mut needed = vec![false; highest];
    for &root in roots {
      needed[root as usize] = true;
    }
    for id in (0..highest).rev() {
      if !needed[id] {
        continue;
      }
      let children: &[NodeId] = &match graph.op(id as NodeId) {
        Op::Unary(_, a) => vec![a],
        Op::Binary(_, a, b) => vec![a, b],
        Op::Select(c, a, b) => vec![c, a, b],
        Op::Table(_, _, a) => vec![a],
        Op::Const(_) | Op::Input(_) => vec![],
      };
      for &child in children {
        needed[child as usize] = true;
      }
    }
    let mut registers = vec![Reg::MAX; highest];
    let mut code = Vec::new();
    for id in (0..highest).filter(|&id| needed[id]) {
      let reg = |node: NodeId| registers[node as usize];
      let instr = match graph.op(id as NodeId) {
        Op::Const(bits) => Instr::Const(f64::from_bits(bits)),
        Op::Input(input) => Instr::Input(input),
        Op::Unary(f, a) => Instr::Unary(f, reg(a)),
        Op::Binary(f, a, b) => Instr::Binary(f, reg(a), reg(b)),
        Op::Select(c, a, b) => Instr::Select(reg(c), reg(a), reg(b)),
        Op::Table(f, index, a) => Instr::Table(f, index, reg(a)),
      };
      registers[id] = code.len() as Reg;
      code.push(instr);
    }
    let outputs = roots.iter().map(|&root| registers[root as usize]).collect();
    (Program::from_code(code), outputs)
  }

  fn from_code(code: Vec<Instr>) -> Program {
    let template = code
      .iter()
      .map(|instr| match instr {
        Instr::Const(value) => *value,
        _ => 0.0,
      })
      .collect();
    let stamp = STAMPS.fetch_add(1, Ordering::Relaxed);
    Program { code, template, stamp }
  }

  pub fn plan(&self, roots: &[Reg]) -> Plan {
    let mut needed = vec![false; self.code.len()];
    for &root in roots {
      needed[root as usize] = true;
    }
    for index in (0..self.code.len()).rev() {
      if !needed[index] {
        continue;
      }
      match self.code[index] {
        Instr::Unary(_, a) | Instr::Table(_, _, a) => needed[a as usize] = true,
        Instr::Binary(_, a, b) => {
          needed[a as usize] = true;
          needed[b as usize] = true;
        }
        Instr::Select(c, a, b) => match self.code[c as usize] {
          Instr::Const(value) => needed[if value != 0.0 { a } else { b } as usize] = true,
          _ => {
            needed[c as usize] = true;
            needed[a as usize] = true;
            needed[b as usize] = true;
          }
        },
        Instr::Const(_) | Instr::Input(_) => {}
      }
    }
    let steps = self
      .code
      .iter()
      .enumerate()
      .filter(|&(index, instr)| needed[index] && !matches!(instr, Instr::Const(_)))
      .map(|(index, &instr)| (index as Reg, Step::from(instr)))
      .collect();
    Plan { steps }
  }

  pub fn full_plan(&self) -> Plan {
    let roots: Vec<Reg> = (0..self.code.len() as Reg).collect();
    self.plan(&roots)
  }

  pub fn run_plan(&self, plan: &Plan, inputs: &Inputs, registers: &mut Registers) {
    if registers.stamp != self.stamp {
      registers.values.clear();
      registers.values.extend_from_slice(&self.template);
      registers.stamp = self.stamp;
    }
    let registers = &mut registers.values;
    for &(target, step) in &plan.steps {
      let value = match step {
        Step::Add(a, b) => registers[a as usize] + registers[b as usize],
        Step::Sub(a, b) => registers[a as usize] - registers[b as usize],
        Step::Mul(a, b) => registers[a as usize] * registers[b as usize],
        Step::Div(a, b) => registers[a as usize] / registers[b as usize],
        Step::Neg(a) => -registers[a as usize],
        Step::Unknown(index) => inputs.unknowns[index],
        Step::Select(c, a, b) => registers[if registers[c as usize] != 0.0 { a } else { b } as usize],
        Step::Other(instr) => execute(instr, inputs, registers),
      };
      registers[target as usize] = value;
    }
  }

  pub fn code(&self) -> &[Instr] {
    &self.code
  }

  pub fn len(&self) -> usize {
    self.code.len()
  }

  pub fn is_empty(&self) -> bool {
    self.code.is_empty()
  }

  pub fn run(&self, inputs: &Inputs, registers: &mut Vec<f64>) {
    registers.clear();
    registers.reserve(self.code.len());
    for instr in &self.code {
      let value = execute(*instr, inputs, registers);
      registers.push(value);
    }
  }

  pub fn specialize(&self, params: &[f64], tables: &[Vec<f64>], temperature: f64) -> Program {
    let inputs = Inputs { tables, temperature, ..Inputs::new(&[], params) };
    let mut fixed = Vec::with_capacity(self.code.len());
    let mut registers = Vec::with_capacity(self.code.len());
    let code = self
      .code
      .iter()
      .map(|&instr| {
        let is_fixed = match instr {
          Instr::Const(_) | Instr::Input(Input::Param(_)) | Instr::Input(Input::Temperature) => true,
          Instr::Input(_) => false,
          Instr::Unary(_, a) | Instr::Table(_, _, a) => fixed[a as usize],
          Instr::Binary(_, a, b) => fixed[a as usize] && fixed[b as usize],
          Instr::Select(c, a, b) => fixed[c as usize] && fixed[if registers[c as usize] != 0.0 { a } else { b } as usize],
        };
        let value = if is_fixed { execute(instr, &inputs, &registers) } else { 0.0 };
        fixed.push(is_fixed);
        registers.push(value);
        if is_fixed { Instr::Const(value) } else { instr }
      })
      .collect();
    Program::from_code(code)
  }
}

#[inline(always)]
fn execute(instr: Instr, inputs: &Inputs, registers: &[f64]) -> f64 {
  match instr {
    Instr::Const(value) => value,
    Instr::Input(Input::Unknown(index)) => inputs.unknowns[index],
    Instr::Input(Input::Param(index)) => inputs.params[index],
    Instr::Input(Input::Temperature) => inputs.temperature,
    Instr::Input(Input::Time) => inputs.time,
    Instr::Input(Input::Coeff) => inputs.coeff,
    Instr::Input(Input::History(index)) => inputs.history.get(index).copied().unwrap_or(0.0),
    Instr::Input(Input::LimitDelta(index)) => inputs.limits.get(index).copied().unwrap_or(0.0),
    Instr::Input(Input::Gmin) => inputs.gmin,
    Instr::Input(Input::SourceScale) => inputs.source_scale,
    Instr::Input(Input::Drive(index)) => inputs.drives.get(index).copied().unwrap_or(0.0),
    Instr::Unary(f, a) => f.apply(registers[a as usize]),
    Instr::Binary(f, a, b) => f.apply(registers[a as usize], registers[b as usize]),
    Instr::Table(f, index, a) => f.apply(inputs.tables.get(index as usize).map_or(&[], Vec::as_slice), registers[a as usize]),
    Instr::Select(c, a, b) => {
      if registers[c as usize] != 0.0 {
        registers[a as usize]
      } else {
        registers[b as usize]
      }
    }
  }
}
