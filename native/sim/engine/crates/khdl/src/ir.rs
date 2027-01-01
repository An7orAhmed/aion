use std::collections::HashMap;

pub type NodeId = u32;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Input {
  Unknown(usize),
  Param(usize),
  Temperature,
  Time,
  Coeff,
  History(usize),
  LimitDelta(usize),
  Gmin,
  SourceScale,
  Drive(usize),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Fn1 {
  Neg,
  Not,
  Exp,
  Ln,
  Log10,
  Sqrt,
  Abs,
  Sin,
  Cos,
  Tan,
  Asin,
  Acos,
  Atan,
  Sinh,
  Cosh,
  Tanh,
  Floor,
  Ceil,
  Limexp,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Fn2 {
  Add,
  Sub,
  Mul,
  Div,
  Rem,
  Pow,
  Min,
  Max,
  Atan2,
  Hypot,
  Lt,
  Le,
  Gt,
  Ge,
  Eq,
  Ne,
  And,
  Or,
}

const LIMEXP_KNEE: f64 = 80.0;

fn truth(value: bool) -> f64 {
  if value { 1.0 } else { 0.0 }
}

impl Fn1 {
  pub fn apply(self, x: f64) -> f64 {
    match self {
      Fn1::Neg => -x,
      Fn1::Not => truth(x == 0.0),
      Fn1::Exp => x.exp(),
      Fn1::Ln => x.ln(),
      Fn1::Log10 => x.log10(),
      Fn1::Sqrt => x.sqrt(),
      Fn1::Abs => x.abs(),
      Fn1::Sin => x.sin(),
      Fn1::Cos => x.cos(),
      Fn1::Tan => x.tan(),
      Fn1::Asin => x.asin(),
      Fn1::Acos => x.acos(),
      Fn1::Atan => x.atan(),
      Fn1::Sinh => x.sinh(),
      Fn1::Cosh => x.cosh(),
      Fn1::Tanh => x.tanh(),
      Fn1::Floor => x.floor(),
      Fn1::Ceil => x.ceil(),
      Fn1::Limexp if x < LIMEXP_KNEE => x.exp(),
      Fn1::Limexp => LIMEXP_KNEE.exp() * (1.0 + x - LIMEXP_KNEE),
    }
  }
}

impl Fn2 {
  pub fn apply(self, a: f64, b: f64) -> f64 {
    match self {
      Fn2::Add => a + b,
      Fn2::Sub => a - b,
      Fn2::Mul => a * b,
      Fn2::Div => a / b,
      Fn2::Rem => a % b,
      Fn2::Pow => a.powf(b),
      Fn2::Min => a.min(b),
      Fn2::Max => a.max(b),
      Fn2::Atan2 => a.atan2(b),
      Fn2::Hypot => a.hypot(b),
      Fn2::Lt => truth(a < b),
      Fn2::Le => truth(a <= b),
      Fn2::Gt => truth(a > b),
      Fn2::Ge => truth(a >= b),
      Fn2::Eq => truth(a == b),
      Fn2::Ne => truth(a != b),
      Fn2::And => truth(a != 0.0 && b != 0.0),
      Fn2::Or => truth(a != 0.0 || b != 0.0),
    }
  }

  fn commutative(self) -> bool {
    matches!(
      self,
      Fn2::Add
        | Fn2::Mul
        | Fn2::Min
        | Fn2::Max
        | Fn2::Hypot
        | Fn2::Eq
        | Fn2::Ne
        | Fn2::And
        | Fn2::Or
    )
  }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum TableFn {
  Value,
  Slope,
  Next,
}

impl TableFn {
  pub fn apply(self, pairs: &[f64], x: f64) -> f64 {
    let count = pairs.len() / 2;
    let at = |index: usize| (pairs[2 * index], pairs[2 * index + 1]);
    if count == 0 {
      return if self == TableFn::Next { f64::INFINITY } else { 0.0 };
    }
    let (mut after, mut high) = (0, count);
    while after < high {
      let middle = (after + high) / 2;
      if at(middle).0 <= x {
        after = middle + 1;
      } else {
        high = middle;
      }
    }
    match self {
      TableFn::Next => {
        if after < count {
          at(after).0
        } else {
          f64::INFINITY
        }
      }
      _ if after == 0 => {
        if self == TableFn::Value {
          at(0).1
        } else {
          0.0
        }
      }
      _ if after == count => {
        if self == TableFn::Value {
          at(count - 1).1
        } else {
          0.0
        }
      }
      _ => {
        let (x0, y0) = at(after - 1);
        let (x1, y1) = at(after);
        let slope = (y1 - y0) / (x1 - x0);
        if self == TableFn::Value {
          y0 + slope * (x - x0)
        } else {
          slope
        }
      }
    }
  }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Op {
  Const(u64),
  Input(Input),
  Unary(Fn1, NodeId),
  Binary(Fn2, NodeId, NodeId),
  Select(NodeId, NodeId, NodeId),
  Table(TableFn, u32, NodeId),
}

#[derive(Default)]
pub struct Graph {
  ops: Vec<Op>,
  varying: Vec<bool>,
  lookup: HashMap<Op, NodeId>,
}

impl Graph {
  pub fn op(&self, id: NodeId) -> Op {
    self.ops[id as usize]
  }

  pub fn is_varying(&self, id: NodeId) -> bool {
    self.varying[id as usize]
  }

  pub fn is_arithmetic(&self, roots: impl Iterator<Item = NodeId>) -> bool {
    let mut stack: Vec<NodeId> = roots.collect();
    let mut seen = vec![false; self.ops.len()];
    while let Some(id) = stack.pop() {
      if !self.is_varying(id) || std::mem::replace(&mut seen[id as usize], true) {
        continue;
      }
      match self.op(id) {
        Op::Const(_) | Op::Input(_) => {}
        Op::Unary(Fn1::Neg, a) => stack.push(a),
        Op::Binary(Fn2::Add | Fn2::Sub | Fn2::Mul | Fn2::Div, a, b) => stack.extend([a, b]),
        _ => return false,
      }
    }
    true
  }

  pub fn value_of(&self, id: NodeId) -> Option<f64> {
    match self.op(id) {
      Op::Const(bits) => Some(f64::from_bits(bits)),
      _ => None,
    }
  }

  fn is_value(&self, id: NodeId, value: f64) -> bool {
    self.value_of(id) == Some(value)
  }

  pub fn is_zero(&self, id: NodeId) -> bool {
    self.is_value(id, 0.0)
  }

  fn intern(&mut self, op: Op) -> NodeId {
    if let Some(&id) = self.lookup.get(&op) {
      return id;
    }
    let varying = match op {
      Op::Const(_) => false,
      Op::Input(input) => matches!(input, Input::Unknown(_) | Input::LimitDelta(_)),
      Op::Unary(_, a) => self.is_varying(a),
      Op::Binary(_, a, b) => self.is_varying(a) || self.is_varying(b),
      Op::Select(c, a, b) => self.is_varying(c) || self.is_varying(a) || self.is_varying(b),
      Op::Table(_, _, a) => self.is_varying(a),
    };
    let id = self.ops.len() as NodeId;
    self.ops.push(op);
    self.varying.push(varying);
    self.lookup.insert(op, id);
    id
  }

  pub fn constant(&mut self, value: f64) -> NodeId {
    let value = if value == 0.0 { 0.0 } else { value };
    self.intern(Op::Const(value.to_bits()))
  }

  pub fn input(&mut self, input: Input) -> NodeId {
    self.intern(Op::Input(input))
  }

  pub fn unary(&mut self, f: Fn1, a: NodeId) -> NodeId {
    if let Some(x) = self.value_of(a) {
      return self.constant(f.apply(x));
    }
    if let (Fn1::Neg, Op::Unary(Fn1::Neg, inner)) = (f, self.op(a)) {
      return inner;
    }
    self.intern(Op::Unary(f, a))
  }

  pub fn binary(&mut self, f: Fn2, a: NodeId, b: NodeId) -> NodeId {
    if let (Some(x), Some(y)) = (self.value_of(a), self.value_of(b)) {
      return self.constant(f.apply(x, y));
    }
    let zero = |graph: &mut Graph| graph.constant(0.0);
    match f {
      Fn2::Add if self.is_zero(a) => return b,
      Fn2::Add if self.is_zero(b) => return a,
      Fn2::Sub if self.is_zero(b) => return a,
      Fn2::Sub if a == b => return zero(self),
      Fn2::Sub if self.is_zero(a) => return self.unary(Fn1::Neg, b),
      Fn2::Mul if self.is_zero(a) || self.is_zero(b) => return zero(self),
      Fn2::Mul if self.is_value(a, 1.0) => return b,
      Fn2::Mul if self.is_value(b, 1.0) => return a,
      Fn2::Mul if self.is_value(a, -1.0) => return self.unary(Fn1::Neg, b),
      Fn2::Mul if self.is_value(b, -1.0) => return self.unary(Fn1::Neg, a),
      Fn2::Div if self.is_zero(a) => return zero(self),
      Fn2::Div if self.is_value(b, 1.0) => return a,
      Fn2::Pow if self.is_value(b, 1.0) => return a,
      Fn2::Pow if self.is_zero(b) => return self.constant(1.0),
      _ => {}
    }
    let (a, b) = if f.commutative() && a > b {
      (b, a)
    } else {
      (a, b)
    };
    self.intern(Op::Binary(f, a, b))
  }

  pub fn select(&mut self, condition: NodeId, yes: NodeId, no: NodeId) -> NodeId {
    if let Some(c) = self.value_of(condition) {
      return if c != 0.0 { yes } else { no };
    }
    if yes == no {
      return yes;
    }
    self.intern(Op::Select(condition, yes, no))
  }

  pub fn table(&mut self, f: TableFn, index: u32, x: NodeId) -> NodeId {
    self.intern(Op::Table(f, index, x))
  }

  pub fn add(&mut self, a: NodeId, b: NodeId) -> NodeId {
    self.binary(Fn2::Add, a, b)
  }

  pub fn sub(&mut self, a: NodeId, b: NodeId) -> NodeId {
    self.binary(Fn2::Sub, a, b)
  }

  pub fn mul(&mut self, a: NodeId, b: NodeId) -> NodeId {
    self.binary(Fn2::Mul, a, b)
  }

  pub fn div(&mut self, a: NodeId, b: NodeId) -> NodeId {
    self.binary(Fn2::Div, a, b)
  }

  pub fn neg(&mut self, a: NodeId) -> NodeId {
    self.unary(Fn1::Neg, a)
  }

  pub fn derivative(
    &mut self,
    id: NodeId,
    wrt: Input,
    memo: &mut HashMap<NodeId, NodeId>,
  ) -> NodeId {
    if !self.is_varying(id) {
      return self.constant(0.0);
    }
    if let Some(&known) = memo.get(&id) {
      return known;
    }
    let result = match self.op(id) {
      Op::Const(_) => self.constant(0.0),
      Op::Input(input) => self.constant(if input == wrt { 1.0 } else { 0.0 }),
      Op::Unary(f, a) => {
        let da = self.derivative(a, wrt, memo);
        if self.is_zero(da) {
          da
        } else {
          self.unary_derivative(f, id, a, da)
        }
      }
      Op::Binary(f, a, b) => {
        let da = self.derivative(a, wrt, memo);
        let db = self.derivative(b, wrt, memo);
        if self.is_zero(da) && self.is_zero(db) {
          da
        } else {
          self.binary_derivative(f, id, a, b, da, db)
        }
      }
      Op::Select(c, a, b) => {
        let da = self.derivative(a, wrt, memo);
        let db = self.derivative(b, wrt, memo);
        self.select(c, da, db)
      }
      Op::Table(TableFn::Value, index, a) => {
        let da = self.derivative(a, wrt, memo);
        let slope = self.table(TableFn::Slope, index, a);
        self.mul(slope, da)
      }
      Op::Table(..) => self.constant(0.0),
    };
    memo.insert(id, result);
    result
  }

  fn unary_derivative(&mut self, f: Fn1, node: NodeId, a: NodeId, da: NodeId) -> NodeId {
    let one = self.constant(1.0);
    match f {
      Fn1::Neg => self.neg(da),
      Fn1::Not | Fn1::Floor | Fn1::Ceil => self.constant(0.0),
      Fn1::Exp => self.mul(node, da),
      Fn1::Ln => self.div(da, a),
      Fn1::Log10 => {
        let ln10 = self.constant(std::f64::consts::LN_10);
        let scaled = self.mul(a, ln10);
        self.div(da, scaled)
      }
      Fn1::Sqrt => {
        let two = self.constant(2.0);
        let twice = self.mul(two, node);
        self.div(da, twice)
      }
      Fn1::Abs => {
        let zero = self.constant(0.0);
        let positive = self.binary(Fn2::Ge, a, zero);
        let negative = self.neg(da);
        self.select(positive, da, negative)
      }
      Fn1::Sin => {
        let cos = self.unary(Fn1::Cos, a);
        self.mul(cos, da)
      }
      Fn1::Cos => {
        let sin = self.unary(Fn1::Sin, a);
        let slope = self.mul(sin, da);
        self.neg(slope)
      }
      Fn1::Tan => {
        let square = self.mul(node, node);
        let slope = self.add(one, square);
        self.mul(slope, da)
      }
      Fn1::Asin | Fn1::Acos => {
        let square = self.mul(a, a);
        let rest = self.sub(one, square);
        let root = self.unary(Fn1::Sqrt, rest);
        let slope = self.div(da, root);
        if f == Fn1::Asin {
          slope
        } else {
          self.neg(slope)
        }
      }
      Fn1::Atan => {
        let square = self.mul(a, a);
        let base = self.add(one, square);
        self.div(da, base)
      }
      Fn1::Sinh => {
        let cosh = self.unary(Fn1::Cosh, a);
        self.mul(cosh, da)
      }
      Fn1::Cosh => {
        let sinh = self.unary(Fn1::Sinh, a);
        self.mul(sinh, da)
      }
      Fn1::Tanh => {
        let square = self.mul(node, node);
        let slope = self.sub(one, square);
        self.mul(slope, da)
      }
      Fn1::Limexp => {
        let knee = self.constant(LIMEXP_KNEE);
        let below = self.binary(Fn2::Lt, a, knee);
        let cap = self.constant(LIMEXP_KNEE.exp());
        let slope = self.select(below, node, cap);
        self.mul(slope, da)
      }
    }
  }

  fn binary_derivative(
    &mut self,
    f: Fn2,
    node: NodeId,
    a: NodeId,
    b: NodeId,
    da: NodeId,
    db: NodeId,
  ) -> NodeId {
    match f {
      Fn2::Add => self.add(da, db),
      Fn2::Sub => self.sub(da, db),
      Fn2::Mul => {
        let left = self.mul(da, b);
        let right = self.mul(a, db);
        self.add(left, right)
      }
      Fn2::Div => {
        let left = self.div(da, b);
        let ratio = self.div(db, b);
        let right = self.mul(node, ratio);
        self.sub(left, right)
      }
      Fn2::Rem => {
        let quotient = self.div(a, b);
        let whole = self.unary(Fn1::Floor, quotient);
        let right = self.mul(whole, db);
        self.sub(da, right)
      }
      Fn2::Pow if self.is_zero(db) => {
        let one = self.constant(1.0);
        let lower = self.sub(b, one);
        let power = self.binary(Fn2::Pow, a, lower);
        let slope = self.mul(b, power);
        self.mul(slope, da)
      }
      Fn2::Pow => {
        let log = self.unary(Fn1::Ln, a);
        let left = self.mul(db, log);
        let scaled = self.mul(b, da);
        let right = self.div(scaled, a);
        let sum = self.add(left, right);
        self.mul(node, sum)
      }
      Fn2::Min | Fn2::Max => {
        let compare = if f == Fn2::Min { Fn2::Le } else { Fn2::Ge };
        let pick = self.binary(compare, a, b);
        self.select(pick, da, db)
      }
      Fn2::Atan2 => {
        let left = self.mul(b, da);
        let right = self.mul(a, db);
        let top = self.sub(left, right);
        let aa = self.mul(a, a);
        let bb = self.mul(b, b);
        let bottom = self.add(aa, bb);
        self.div(top, bottom)
      }
      Fn2::Hypot => {
        let left = self.mul(a, da);
        let right = self.mul(b, db);
        let top = self.add(left, right);
        self.div(top, node)
      }
      Fn2::Lt | Fn2::Le | Fn2::Gt | Fn2::Ge | Fn2::Eq | Fn2::Ne | Fn2::And | Fn2::Or => {
        self.constant(0.0)
      }
    }
  }
}
