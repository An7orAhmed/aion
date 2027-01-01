use std::collections::HashMap;

use crate::ast::*;
use crate::diagnostic::{Diagnostics, Span};
use crate::logic::{Logic, MAX_WIDTH};
use crate::vm::{Program, Reg};

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Family {
  pub name: &'static str,
  pub vil: f64,
  pub vih: f64,
  pub voh: f64,
  pub vol: f64,
  pub rout: f64,
  pub rise: f64,
}

pub const FAMILIES: [Family; 4] = [
  Family { name: "hc", vil: 1.5, vih: 3.5, voh: 5.0, vol: 0.0, rout: 50.0, rise: 6e-9 },
  Family { name: "hct", vil: 0.8, vih: 2.0, voh: 5.0, vol: 0.0, rout: 50.0, rise: 6e-9 },
  Family { name: "lvc", vil: 0.8, vih: 2.0, voh: 3.3, vol: 0.0, rout: 25.0, rise: 2e-9 },
  Family { name: "ls", vil: 0.8, vih: 2.0, voh: 3.4, vol: 0.2, rout: 100.0, rise: 10e-9 },
];

impl Family {
  pub fn of(index: f64) -> &'static Family {
    &FAMILIES[(index.max(0.0) as usize).min(FAMILIES.len() - 1)]
  }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Storage {
  Net,
  Variable,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Signal {
  pub name: String,
  pub width: u32,
  pub lsb: i64,
  pub ascending: bool,
  pub vector: bool,
  pub storage: Storage,
  pub direction: Option<Direction>,
  pub init: Option<DExpr>,
}

impl Signal {
  pub fn offset(&self, index: i64) -> Option<u32> {
    let offset = if self.ascending { self.lsb - index } else { index - self.lsb };
    (0..self.width as i64).contains(&offset).then_some(offset as u32)
  }

  pub fn index(&self, offset: u32) -> i64 {
    if self.ascending { self.lsb - offset as i64 } else { self.lsb + offset as i64 }
  }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Pin {
  pub name: String,
  pub signal: usize,
  pub bit: u32,
  pub direction: Direction,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UOp {
  Not,
  BitNot,
  Neg,
  ReduceAnd,
  ReduceOr,
  ReduceXor,
  ReduceNand,
  ReduceNor,
  ReduceXnor,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BOp {
  And,
  Or,
  BitAnd,
  BitOr,
  BitXor,
  BitXnor,
  Eq,
  Ne,
  CaseEq,
  CaseNe,
  Lt,
  Le,
  Gt,
  Ge,
  Shl,
  Shr,
  Add,
  Sub,
  Mul,
  Div,
  Rem,
  Pow,
}

#[derive(Clone, Debug, PartialEq)]
pub enum DExpr {
  Const(Logic),
  Param(usize, u32),
  Signal(usize),
  Index(usize, Box<DExpr>),
  Slice(usize, u32, u32),
  Unary(UOp, Box<DExpr>),
  Binary(BOp, Box<DExpr>, Box<DExpr>),
  Ternary(Box<DExpr>, Box<DExpr>, Box<DExpr>),
  Concat(Vec<DExpr>),
  Resize(Box<DExpr>, u32),
}

impl DExpr {
  pub fn reads(&self, into: &mut Vec<usize>) {
    match self {
      DExpr::Const(_) | DExpr::Param(..) => {}
      DExpr::Signal(signal) | DExpr::Slice(signal, ..) => push_unique(into, *signal),
      DExpr::Index(signal, index) => {
        push_unique(into, *signal);
        index.reads(into);
      }
      DExpr::Unary(_, value) | DExpr::Resize(value, _) => value.reads(into),
      DExpr::Binary(_, left, right) => {
        left.reads(into);
        right.reads(into);
      }
      DExpr::Ternary(condition, yes, no) => {
        condition.reads(into);
        yes.reads(into);
        no.reads(into);
      }
      DExpr::Concat(parts) => parts.iter().for_each(|part| part.reads(into)),
    }
  }
}

fn push_unique(into: &mut Vec<usize>, signal: usize) {
  if !into.contains(&signal) {
    into.push(signal);
  }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Target {
  Whole(usize),
  Bit(usize, DExpr),
  Slice(usize, u32, u32),
  Concat(Vec<Target>),
}

impl Target {
  pub fn width(&self, signals: &[Signal]) -> u32 {
    match self {
      Target::Whole(signal) => signals[*signal].width,
      Target::Bit(..) => 1,
      Target::Slice(_, _, width) => *width,
      Target::Concat(parts) => parts.iter().map(|part| part.width(signals)).sum(),
    }
  }

  fn reads(&self, into: &mut Vec<usize>) {
    match self {
      Target::Bit(_, index) => index.reads(into),
      Target::Concat(parts) => parts.iter().for_each(|part| part.reads(into)),
      _ => {}
    }
  }

  fn signals(&self, into: &mut Vec<usize>) {
    match self {
      Target::Whole(signal) | Target::Bit(signal, _) | Target::Slice(signal, ..) => push_unique(into, *signal),
      Target::Concat(parts) => parts.iter().for_each(|part| part.signals(into)),
    }
  }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Trigger {
  pub signal: usize,
  pub bit: Option<u32>,
  pub edge: Edge,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Instr {
  Assign {
    target: Target,
    value: DExpr,
    nonblocking: bool,
    delay: Option<usize>,
  },
  Jump(usize),
  Branch {
    condition: DExpr,
    otherwise: usize,
  },
  Delay(usize),
  Wait(Vec<Trigger>),
  Halt,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Process {
  pub code: Vec<Instr>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ContAssign {
  pub target: Target,
  pub value: DExpr,
  pub delay: Option<usize>,
  pub reads: Vec<usize>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Design {
  pub signals: Vec<Signal>,
  pub pins: Vec<Pin>,
  pub assigns: Vec<ContAssign>,
  pub processes: Vec<Process>,
  pub delay_program: Program,
  pub delays: Vec<Reg>,
}

impl Design {
  pub fn pin_index(&self, name: &str) -> Option<usize> {
    self.pins.iter().position(|pin| pin.name == name)
  }
}

pub struct Lowered {
  pub design: Design,
  pub delays: Vec<Expr>,
}

pub struct Lowering<'a> {
  diagnostics: &'a mut Diagnostics,
  params: &'a HashMap<String, usize>,
  defaults: &'a [f64],
  signals: Vec<Signal>,
  names: HashMap<String, usize>,
  delays: Vec<Expr>,
}

fn range_error(span: Span) -> String {
  let _ = span;
  format!("Widths must be 1 to {MAX_WIDTH} bits")
}

impl<'a> Lowering<'a> {
  pub fn new(diagnostics: &'a mut Diagnostics, params: &'a HashMap<String, usize>, defaults: &'a [f64]) -> Self {
    Self {
      diagnostics,
      params,
      defaults,
      signals: Vec::new(),
      names: HashMap::new(),
      delays: Vec::new(),
    }
  }

  fn error(&mut self, message: impl Into<String>, span: Span) {
    self.diagnostics.error(message, span);
  }

  pub fn module(mut self, module: &Module) -> Lowered {
    for item in &module.items {
      match item {
        Item::Ports { direction, names, range, reg } => {
          let storage = if *reg { Storage::Variable } else { Storage::Net };
          for name in names {
            self.declare(name, range.as_ref(), storage, Some(*direction));
          }
        }
        Item::Signals { kind, range, names } => {
          let storage = match kind {
            SignalKind::Reg => Storage::Variable,
            SignalKind::Wire => Storage::Net,
          };
          for (name, _) in names {
            self.declare(name, range.as_ref(), storage, None);
          }
        }
        Item::Vars { kind, vars } => {
          for (name, init) in vars {
            if *kind == ValueKind::Real {
              self.error("Use reg or integer in digital modules", name.span);
              continue;
            }
            self.declare_integer(name);
            if let Some(init) = init {
              let signal = self.names[&name.name];
              let value = self.lower(init, 32);
              self.signals[signal].init = Some(value);
            }
          }
        }
        Item::Nets { discipline, .. } => self.error("Digital modules use wire and reg, not disciplines", discipline.span),
        Item::Analog(_) => self.error("A module cannot mix analog and digital code yet", module.name.span),
        Item::Instance(instance) => self.error("Instances in digital modules are not supported yet", instance.name.span),
        _ => {}
      }
    }

    let mut pins = Vec::new();
    for port in &module.ports {
      let Some(&signal) = self.names.get(&port.name) else {
        self.error(format!("Port '{}' needs input, output or inout", port.name), port.span);
        continue;
      };
      let Some(direction) = self.signals[signal].direction else {
        self.error(format!("Port '{}' needs input, output or inout", port.name), port.span);
        continue;
      };
      let info = &self.signals[signal];
      for bit in 0..info.width {
        let name = if info.vector { format!("{}[{}]", info.name, info.index(bit)) } else { info.name.clone() };
        pins.push(Pin { name, signal, bit, direction });
      }
    }
    for (name, &signal) in &self.names {
      if self.signals[signal].direction.is_some() && !module.ports.iter().any(|port| &port.name == name) {
        let span = module.name.span;
        self.diagnostics.error(format!("'{name}' is not in the port list"), span);
      }
    }

    let mut assigns = Vec::new();
    let mut processes = Vec::new();
    for item in &module.items {
      match item {
        Item::Signals { kind: SignalKind::Wire, names, .. } => {
          for (name, init) in names {
            if let Some(init) = init {
              let target = LValue::Name(name.clone());
              if let Some(assign) = self.cont_assign(&target, init, None) {
                assigns.push(assign);
              }
            }
          }
        }
        Item::Signals { kind: SignalKind::Reg, names, .. } => {
          for (name, init) in names {
            if let Some(init) = init {
              let signal = self.names[&name.name];
              let width = self.signals[signal].width;
              let value = self.lower(init, width);
              self.signals[signal].init = Some(value);
            }
          }
        }
        Item::Assign { delay, target, value } => {
          if let Some(assign) = self.cont_assign(target, value, delay.as_ref()) {
            assigns.push(assign);
          }
        }
        Item::Always(stmt) => {
          let mut code = Vec::new();
          self.stmt(stmt, &mut code);
          if !code.iter().any(|instr| matches!(instr, Instr::Wait(_) | Instr::Delay(_))) {
            self.error("always needs @ or # timing", module.name.span);
          }
          code.push(Instr::Jump(0));
          processes.push(Process { code });
        }
        Item::Initial(stmt) => {
          let mut code = Vec::new();
          self.stmt(stmt, &mut code);
          code.push(Instr::Halt);
          processes.push(Process { code });
        }
        _ => {}
      }
    }

    Lowered {
      design: Design {
        signals: self.signals,
        pins,
        assigns,
        processes,
        delay_program: Program::default(),
        delays: Vec::new(),
      },
      delays: self.delays,
    }
  }

  fn declare(&mut self, name: &Ident, range: Option<&BitRange>, storage: Storage, direction: Option<Direction>) {
    let shape = match range {
      Some(range) => self.shape(range),
      None => Some((1, 0, false)),
    };
    let Some((width, lsb, ascending)) = shape else { return };
    if let Some(&signal) = self.names.get(&name.name) {
      let known = &mut self.signals[signal];
      let duplicate = (direction.is_some() && known.direction.is_some())
        || (direction.is_none() && known.direction.is_none())
        || (storage == Storage::Variable && known.storage == Storage::Variable);
      if duplicate {
        self.error(format!("'{}' is already declared", name.name), name.span);
        return;
      }
      if range.is_some() && known.vector && (known.width, known.lsb, known.ascending) != (width, lsb, ascending) {
        self.error(format!("'{}' has two different ranges", name.name), name.span);
        return;
      }
      if storage == Storage::Variable {
        known.storage = Storage::Variable;
      }
      if direction.is_some() {
        known.direction = direction;
      }
      if range.is_some() {
        known.width = width;
        known.lsb = lsb;
        known.ascending = ascending;
        known.vector = true;
      }
      return;
    }
    if self.params.contains_key(&name.name) {
      self.error(format!("'{}' is already a parameter", name.name), name.span);
      return;
    }
    self.names.insert(name.name.clone(), self.signals.len());
    self.signals.push(Signal {
      name: name.name.clone(),
      width,
      lsb,
      ascending,
      vector: range.is_some(),
      storage,
      direction,
      init: None,
    });
  }

  fn declare_integer(&mut self, name: &Ident) {
    if self.names.contains_key(&name.name) || self.params.contains_key(&name.name) {
      self.error(format!("'{}' is already declared", name.name), name.span);
      return;
    }
    self.names.insert(name.name.clone(), self.signals.len());
    self.signals.push(Signal {
      name: name.name.clone(),
      width: 32,
      lsb: 0,
      ascending: false,
      vector: true,
      storage: Storage::Variable,
      direction: None,
      init: None,
    });
  }

  fn shape(&mut self, range: &BitRange) -> Option<(u32, i64, bool)> {
    let msb = self.constant(&range.msb)?;
    let lsb = self.constant(&range.lsb)?;
    let width = (msb - lsb).unsigned_abs() + 1;
    if width > MAX_WIDTH as u64 {
      let span = range.msb.span.to(range.lsb.span);
      self.error(range_error(span), span);
      return None;
    }
    Some((width as u32, lsb, msb < lsb))
  }

  fn constant(&mut self, expr: &Expr) -> Option<i64> {
    let value = self.evaluate(expr);
    if value.is_none() {
      self.error("Expected a constant whole number", expr.span);
    }
    value
  }

  fn evaluate(&self, expr: &Expr) -> Option<i64> {
    Some(match &expr.kind {
      ExprKind::Number(value) if value.fract() == 0.0 => *value as i64,
      ExprKind::Bits { value, .. } => value.value()? as i64,
      ExprKind::Name(name) => {
        let value = self.defaults.get(*self.params.get(name)?)?;
        if value.fract() != 0.0 {
          return None;
        }
        *value as i64
      }
      ExprKind::Unary(UnaryOp::Neg, value) => -self.evaluate(value)?,
      ExprKind::Unary(UnaryOp::Plus, value) => self.evaluate(value)?,
      ExprKind::Binary(op, left, right) => {
        let (a, b) = (self.evaluate(left)?, self.evaluate(right)?);
        match op {
          BinaryOp::Add => a.checked_add(b)?,
          BinaryOp::Sub => a.checked_sub(b)?,
          BinaryOp::Mul => a.checked_mul(b)?,
          BinaryOp::Div => a.checked_div(b)?,
          BinaryOp::Rem => a.checked_rem(b)?,
          BinaryOp::Shl => a.checked_shl(u32::try_from(b).ok()?)?,
          BinaryOp::Shr => a.checked_shr(u32::try_from(b).ok()?)?,
          BinaryOp::Pow => a.checked_pow(u32::try_from(b).ok()?)?,
          _ => return None,
        }
      }
      ExprKind::Ternary(condition, yes, no) => {
        if self.evaluate(condition)? != 0 {
          self.evaluate(yes)?
        } else {
          self.evaluate(no)?
        }
      }
      _ => return None,
    })
  }

  fn signal(&mut self, name: &str, span: Span) -> Option<usize> {
    let found = self.names.get(name).copied();
    if found.is_none() {
      if self.params.contains_key(name) {
        self.error(format!("Parameter '{name}' has no bits to select"), span);
      } else {
        self.error(format!("Unknown signal '{name}'"), span);
      }
    }
    found
  }

  fn slice_range(&mut self, signal: usize, msb: &Expr, lsb: &Expr) -> Option<(u32, u32)> {
    let high = self.constant(msb)?;
    let low = self.constant(lsb)?;
    let info = &self.signals[signal];
    let (Some(a), Some(b)) = (info.offset(high), info.offset(low)) else {
      let span = msb.span.to(lsb.span);
      let name = info.name.clone();
      self.error(format!("Part select is outside '{name}'"), span);
      return None;
    };
    Some((a.min(b), a.abs_diff(b) + 1))
  }

  fn width_of(&self, expr: &Expr) -> u32 {
    match &expr.kind {
      ExprKind::Bits { value, .. } => value.width,
      ExprKind::Name(name) => self.names.get(name).map_or(32, |&signal| self.signals[signal].width),
      ExprKind::Index(..) => 1,
      ExprKind::Slice(name, msb, lsb) => match (self.evaluate(msb), self.evaluate(lsb)) {
        (Some(high), Some(low)) if self.names.contains_key(&name.name) => (high - low).unsigned_abs() as u32 + 1,
        _ => 1,
      },
      ExprKind::Concat(parts) => parts.iter().map(|part| self.width_of(part)).sum::<u32>().clamp(1, MAX_WIDTH),
      ExprKind::Repeat(count, parts) => {
        let count = self.evaluate(count).unwrap_or(1).max(1) as u32;
        (count * parts.iter().map(|part| self.width_of(part)).sum::<u32>()).clamp(1, MAX_WIDTH)
      }
      ExprKind::Unary(UnaryOp::Neg | UnaryOp::Plus | UnaryOp::BitNot, value) => self.width_of(value),
      ExprKind::Unary(..) => 1,
      ExprKind::Binary(op, left, right) => match op {
        BinaryOp::Add
        | BinaryOp::Sub
        | BinaryOp::Mul
        | BinaryOp::Div
        | BinaryOp::Rem
        | BinaryOp::BitAnd
        | BinaryOp::BitOr
        | BinaryOp::BitXor
        | BinaryOp::BitXnor => self.width_of(left).max(self.width_of(right)),
        BinaryOp::Shl | BinaryOp::Shr | BinaryOp::Pow => self.width_of(left),
        _ => 1,
      },
      ExprKind::Ternary(_, yes, no) => self.width_of(yes).max(self.width_of(no)),
      _ => 32,
    }
  }

  fn fit(value: DExpr, from: u32, to: u32) -> DExpr {
    match value {
      DExpr::Const(logic) => DExpr::Const(logic.resize(to)),
      DExpr::Param(index, _) if from != to => DExpr::Param(index, to),
      value if from == to => value,
      value => DExpr::Resize(Box::new(value), to),
    }
  }

  fn lower_self(&mut self, expr: &Expr) -> DExpr {
    let width = self.width_of(expr);
    self.lower(expr, width)
  }

  fn invalid(&mut self, message: &str, span: Span, width: u32) -> DExpr {
    self.error(message, span);
    DExpr::Const(Logic::x(width))
  }

  fn lower(&mut self, expr: &Expr, width: u32) -> DExpr {
    match &expr.kind {
      ExprKind::Number(value) => {
        if value.fract() != 0.0 || *value < 0.0 || *value > u32::MAX as f64 {
          return self.invalid("Use whole numbers in digital logic", expr.span, width);
        }
        DExpr::Const(Logic::from_u64(*value as u64, 32).resize(width))
      }
      ExprKind::Bits { value, .. } => DExpr::Const(value.resize(width)),
      ExprKind::Name(name) => {
        if let Some(&signal) = self.names.get(name) {
          return Self::fit(DExpr::Signal(signal), self.signals[signal].width, width);
        }
        if let Some(&param) = self.params.get(name) {
          return DExpr::Param(param, width);
        }
        self.invalid(&format!("Unknown signal '{name}'"), expr.span, width)
      }
      ExprKind::Index(name, index) => {
        let Some(signal) = self.signal(&name.name, name.span) else {
          return DExpr::Const(Logic::x(width));
        };
        let bit = match self.evaluate(index) {
          Some(index) => match self.signals[signal].offset(index) {
            Some(offset) => DExpr::Slice(signal, offset, 1),
            None => DExpr::Const(Logic::x(1)),
          },
          None => DExpr::Index(signal, Box::new(self.lower_self(index))),
        };
        Self::fit(bit, 1, width)
      }
      ExprKind::Slice(name, msb, lsb) => {
        let Some(signal) = self.signal(&name.name, name.span) else {
          return DExpr::Const(Logic::x(width));
        };
        match self.slice_range(signal, msb, lsb) {
          Some((offset, size)) => Self::fit(DExpr::Slice(signal, offset, size), size, width),
          None => DExpr::Const(Logic::x(width)),
        }
      }
      ExprKind::Concat(parts) => {
        let lowered: Vec<DExpr> = parts.iter().map(|part| self.lower_self(part)).collect();
        let total = self.width_of(expr);
        Self::fit(DExpr::Concat(lowered), total, width)
      }
      ExprKind::Repeat(count, parts) => {
        let Some(count) = self.constant(count).filter(|count| *count > 0) else {
          return DExpr::Const(Logic::x(width));
        };
        let lowered: Vec<DExpr> = parts.iter().map(|part| self.lower_self(part)).collect();
        let repeated = (0..count).flat_map(|_| lowered.clone()).collect();
        let total = self.width_of(expr);
        Self::fit(DExpr::Concat(repeated), total, width)
      }
      ExprKind::Unary(op, value) => {
        let reduce = |op| UOp::from(op);
        match op {
          UnaryOp::Plus => self.lower(value, width),
          UnaryOp::Neg => DExpr::Unary(UOp::Neg, Box::new(self.lower(value, width))),
          UnaryOp::BitNot => DExpr::Unary(UOp::BitNot, Box::new(self.lower(value, width))),
          other => {
            let inner = self.lower_self(value);
            Self::fit(DExpr::Unary(reduce(*other), Box::new(inner)), 1, width)
          }
        }
      }
      ExprKind::Binary(op, left, right) => {
        let bop = BOp::from(*op);
        match op {
          BinaryOp::Add
          | BinaryOp::Sub
          | BinaryOp::Mul
          | BinaryOp::Div
          | BinaryOp::Rem
          | BinaryOp::BitAnd
          | BinaryOp::BitOr
          | BinaryOp::BitXor
          | BinaryOp::BitXnor => DExpr::Binary(bop, Box::new(self.lower(left, width)), Box::new(self.lower(right, width))),
          BinaryOp::Shl | BinaryOp::Shr | BinaryOp::Pow => {
            DExpr::Binary(bop, Box::new(self.lower(left, width)), Box::new(self.lower_self(right)))
          }
          BinaryOp::And | BinaryOp::Or => {
            let compared = DExpr::Binary(bop, Box::new(self.lower_self(left)), Box::new(self.lower_self(right)));
            Self::fit(compared, 1, width)
          }
          _ => {
            let common = self.width_of(left).max(self.width_of(right));
            let compared = DExpr::Binary(bop, Box::new(self.lower(left, common)), Box::new(self.lower(right, common)));
            Self::fit(compared, 1, width)
          }
        }
      }
      ExprKind::Ternary(condition, yes, no) => DExpr::Ternary(
        Box::new(self.lower_self(condition)),
        Box::new(self.lower(yes, width)),
        Box::new(self.lower(no, width)),
      ),
      ExprKind::Str(_) | ExprKind::Macro(_) | ExprKind::System { .. } | ExprKind::Call { .. } => {
        self.invalid("Not allowed in digital logic", expr.span, width)
      }
    }
  }

  fn target(&mut self, target: &LValue, storage: Storage) -> Option<Target> {
    let check = |this: &mut Self, signal: usize, span: Span| -> Option<usize> {
      let info = &this.signals[signal];
      if info.direction == Some(Direction::Input) {
        let name = info.name.clone();
        this.error(format!("Input '{name}' cannot be assigned"), span);
        return None;
      }
      if info.storage != storage {
        let name = info.name.clone();
        let message = match storage {
          Storage::Variable => format!("'{name}' must be a reg to assign it in always or initial"),
          Storage::Net => format!("'{name}' is a reg, use a wire for assign"),
        };
        this.error(message, span);
        return None;
      }
      Some(signal)
    };
    match target {
      LValue::Name(name) => {
        let signal = self.signal(&name.name, name.span)?;
        Some(Target::Whole(check(self, signal, name.span)?))
      }
      LValue::Index(name, index) => {
        let signal = self.signal(&name.name, name.span)?;
        let signal = check(self, signal, name.span)?;
        match self.evaluate(index) {
          Some(value) => match self.signals[signal].offset(value) {
            Some(offset) => Some(Target::Slice(signal, offset, 1)),
            None => {
              self.error("Bit select is outside the signal", index.span);
              None
            }
          },
          None if storage == Storage::Net => {
            self.error("assign needs a constant bit select", index.span);
            None
          }
          None => Some(Target::Bit(signal, self.lower_self(index))),
        }
      }
      LValue::Slice(name, msb, lsb) => {
        let signal = self.signal(&name.name, name.span)?;
        let signal = check(self, signal, name.span)?;
        let (offset, size) = self.slice_range(signal, msb, lsb)?;
        Some(Target::Slice(signal, offset, size))
      }
      LValue::Concat(parts, _) => {
        let parts: Option<Vec<Target>> = parts.iter().map(|part| self.target(part, storage)).collect();
        Some(Target::Concat(parts?))
      }
    }
  }

  fn assigned_value(&mut self, target: &Target, value: &Expr) -> DExpr {
    let size = target.width(&self.signals);
    let width = size.max(self.width_of(value));
    let lowered = self.lower(value, width);
    Self::fit(lowered, width, size)
  }

  fn delay_slot(&mut self, delay: &Expr) -> usize {
    self.delays.push(delay.clone());
    self.delays.len() - 1
  }

  fn cont_assign(&mut self, target: &LValue, value: &Expr, delay: Option<&Expr>) -> Option<ContAssign> {
    let target = self.target(target, Storage::Net)?;
    let value = self.assigned_value(&target, value);
    let mut reads = Vec::new();
    value.reads(&mut reads);
    let delay = delay.map(|delay| self.delay_slot(delay));
    Some(ContAssign { target, value, delay, reads })
  }

  fn stmt(&mut self, stmt: &Stmt, code: &mut Vec<Instr>) {
    match stmt {
      Stmt::Empty => {}
      Stmt::Block(body) => body.iter().for_each(|stmt| self.stmt(stmt, code)),
      Stmt::Assign { target, value } => self.drive(&LValue::Name(target.clone()), false, None, value, code),
      Stmt::Drive { target, nonblocking, delay, value } => self.drive(target, *nonblocking, delay.as_ref(), value, code),
      Stmt::If { condition, then, otherwise } => {
        let condition = self.lower_self(condition);
        let branch = code.len();
        code.push(Instr::Branch { condition, otherwise: 0 });
        self.stmt(then, code);
        let target = match otherwise {
          Some(otherwise) => {
            let jump = code.len();
            code.push(Instr::Jump(0));
            let start = code.len();
            self.stmt(otherwise, code);
            code[jump] = Instr::Jump(code.len());
            start
          }
          None => code.len(),
        };
        if let Instr::Branch { otherwise, .. } = &mut code[branch] {
          *otherwise = target;
        }
      }
      Stmt::Case { subject, arms } => {
        let mut common = self.width_of(subject);
        for arm in arms {
          for label in &arm.labels {
            common = common.max(self.width_of(label));
          }
        }
        let mut ends = Vec::new();
        let mut fallback = None;
        for arm in arms {
          if arm.labels.is_empty() {
            if fallback.is_some() {
              self.error("Only one default is allowed", subject.span);
            }
            fallback = Some(&arm.body);
            continue;
          }
          let subject_value = self.lower(subject, common);
          let mut condition = None;
          for label in &arm.labels {
            let label = self.lower(label, common);
            let equal = DExpr::Binary(BOp::CaseEq, Box::new(subject_value.clone()), Box::new(label));
            condition = Some(match condition {
              Some(previous) => DExpr::Binary(BOp::Or, Box::new(previous), Box::new(equal)),
              None => equal,
            });
          }
          let branch = code.len();
          code.push(Instr::Branch { condition: condition.unwrap(), otherwise: 0 });
          self.stmt(&arm.body, code);
          ends.push(code.len());
          code.push(Instr::Jump(0));
          let next = code.len();
          if let Instr::Branch { otherwise, .. } = &mut code[branch] {
            *otherwise = next;
          }
        }
        if let Some(body) = fallback {
          self.stmt(body, code);
        }
        let end = code.len();
        for jump in ends {
          code[jump] = Instr::Jump(end);
        }
      }
      Stmt::For { init, condition, step, body } => {
        self.stmt(init, code);
        let top = code.len();
        let condition = self.lower_self(condition);
        code.push(Instr::Branch { condition, otherwise: 0 });
        self.stmt(body, code);
        self.stmt(step, code);
        code.push(Instr::Jump(top));
        let end = code.len();
        if let Instr::Branch { otherwise, .. } = &mut code[top] {
          *otherwise = end;
        }
      }
      Stmt::Forever(body) => {
        let top = code.len();
        self.stmt(body, code);
        if !code[top..].iter().any(|instr| matches!(instr, Instr::Wait(_) | Instr::Delay(_))) {
          self.error("forever needs @ or # timing", Span::default());
        }
        code.push(Instr::Jump(top));
      }
      Stmt::Delay { delay, body } => {
        let slot = self.delay_slot(delay);
        code.push(Instr::Delay(slot));
        self.stmt(body, code);
      }
      Stmt::Wait { events, body, span } => {
        let wait = code.len();
        code.push(Instr::Wait(Vec::new()));
        let triggers = match events {
          Some(events) => events.iter().filter_map(|event| self.trigger(event)).collect(),
          None => {
            self.stmt(body, code);
            let mut reads = Vec::new();
            for instr in &code[wait + 1..] {
              match instr {
                Instr::Assign { target, value, .. } => {
                  value.reads(&mut reads);
                  target.reads(&mut reads);
                }
                Instr::Branch { condition, .. } => condition.reads(&mut reads),
                _ => {}
              }
            }
            let mut written = Vec::new();
            for instr in &code[wait + 1..] {
              if let Instr::Assign { target, .. } = instr {
                target.signals(&mut written);
              }
            }
            reads.retain(|signal| !written.contains(signal) || self.signals[*signal].direction == Some(Direction::Input));
            if reads.is_empty() {
              self.error("@* has nothing to wait on", *span);
            }
            code[wait] = Instr::Wait(reads.into_iter().map(|signal| Trigger { signal, bit: None, edge: Edge::Any }).collect());
            return;
          }
        };
        code[wait] = Instr::Wait(triggers);
        self.stmt(body, code);
      }
      Stmt::Contribute { access, .. } => self.error("Contributions are only allowed in analog code", access.span),
      Stmt::Task { name, .. } => self.error(format!("${} is not supported in digital code yet", name.name), name.span),
    }
  }

  fn trigger(&mut self, event: &EventExpr) -> Option<Trigger> {
    let edged = event.edge != Edge::Any;
    match &event.signal.kind {
      ExprKind::Name(name) => {
        let signal = self.signal(name, event.signal.span)?;
        Some(Trigger { signal, bit: edged.then_some(0), edge: event.edge })
      }
      ExprKind::Index(name, index) => {
        let signal = self.signal(&name.name, name.span)?;
        let offset = self.constant(index).and_then(|value| self.signals[signal].offset(value));
        if offset.is_none() {
          self.error("Bit select is outside the signal", index.span);
        }
        Some(Trigger { signal, bit: offset, edge: event.edge })
      }
      _ => {
        self.error("Wait on a signal name or a bit", event.signal.span);
        None
      }
    }
  }

  fn drive(&mut self, target: &LValue, nonblocking: bool, delay: Option<&Expr>, value: &Expr, code: &mut Vec<Instr>) {
    let Some(target) = self.target(target, Storage::Variable) else { return };
    let value = self.assigned_value(&target, value);
    let delay = delay.map(|delay| self.delay_slot(delay));
    code.push(Instr::Assign { target, value, nonblocking, delay });
  }
}

impl From<UnaryOp> for UOp {
  fn from(op: UnaryOp) -> UOp {
    match op {
      UnaryOp::Plus | UnaryOp::Neg => UOp::Neg,
      UnaryOp::Not => UOp::Not,
      UnaryOp::BitNot => UOp::BitNot,
      UnaryOp::ReduceAnd => UOp::ReduceAnd,
      UnaryOp::ReduceOr => UOp::ReduceOr,
      UnaryOp::ReduceXor => UOp::ReduceXor,
      UnaryOp::ReduceNand => UOp::ReduceNand,
      UnaryOp::ReduceNor => UOp::ReduceNor,
      UnaryOp::ReduceXnor => UOp::ReduceXnor,
    }
  }
}

impl From<BinaryOp> for BOp {
  fn from(op: BinaryOp) -> BOp {
    match op {
      BinaryOp::Or => BOp::Or,
      BinaryOp::And => BOp::And,
      BinaryOp::BitOr => BOp::BitOr,
      BinaryOp::BitXor => BOp::BitXor,
      BinaryOp::BitXnor => BOp::BitXnor,
      BinaryOp::BitAnd => BOp::BitAnd,
      BinaryOp::Eq => BOp::Eq,
      BinaryOp::Ne => BOp::Ne,
      BinaryOp::CaseEq => BOp::CaseEq,
      BinaryOp::CaseNe => BOp::CaseNe,
      BinaryOp::Lt => BOp::Lt,
      BinaryOp::Le => BOp::Le,
      BinaryOp::Gt => BOp::Gt,
      BinaryOp::Ge => BOp::Ge,
      BinaryOp::Shl => BOp::Shl,
      BinaryOp::Shr => BOp::Shr,
      BinaryOp::Add => BOp::Add,
      BinaryOp::Sub => BOp::Sub,
      BinaryOp::Mul => BOp::Mul,
      BinaryOp::Div => BOp::Div,
      BinaryOp::Rem => BOp::Rem,
      BinaryOp::Pow => BOp::Pow,
    }
  }
}
