use crate::diagnostic::Span;
use crate::logic::Logic;
use serde::Serialize;

#[derive(Clone, Debug, PartialEq)]
pub struct Ident {
  pub name: String,
  pub span: Span,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(untagged)]
pub enum AttrValue {
  Text(String),
  Number(f64),
}

#[derive(Clone, Debug, PartialEq)]
pub struct Attr {
  pub name: Ident,
  pub value: AttrValue,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Module {
  pub name: Ident,
  pub attrs: Vec<Attr>,
  pub ports: Vec<Ident>,
  pub items: Vec<Item>,
  pub span: Span,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Direction {
  Input,
  Output,
  Inout,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ValueKind {
  Real,
  Integer,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Item {
  Ports {
    direction: Direction,
    names: Vec<Ident>,
    range: Option<BitRange>,
    reg: bool,
  },
  Signals {
    kind: SignalKind,
    range: Option<BitRange>,
    names: Vec<(Ident, Option<Expr>)>,
  },
  Assign {
    delay: Option<Expr>,
    target: LValue,
    value: Expr,
  },
  Always(Stmt),
  Initial(Stmt),
  Nets {
    discipline: Ident,
    names: Vec<Ident>,
  },
  Param(ParamDecl),
  Table(TableDecl),
  Vars {
    kind: ValueKind,
    vars: Vec<(Ident, Option<Expr>)>,
  },
  Analog(Stmt),
  Instance(Instance),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SignalKind {
  Wire,
  Reg,
}

#[derive(Clone, Debug, PartialEq)]
pub struct BitRange {
  pub msb: Expr,
  pub lsb: Expr,
}

#[derive(Clone, Debug, PartialEq)]
pub enum LValue {
  Name(Ident),
  Index(Ident, Expr),
  Slice(Ident, Expr, Expr),
  Concat(Vec<LValue>, Span),
}

impl LValue {
  pub fn span(&self) -> Span {
    match self {
      LValue::Name(name) | LValue::Index(name, _) | LValue::Slice(name, _, _) => name.span,
      LValue::Concat(_, span) => *span,
    }
  }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Edge {
  Any,
  Pos,
  Neg,
}

#[derive(Clone, Debug, PartialEq)]
pub struct EventExpr {
  pub edge: Edge,
  pub signal: Expr,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Instance {
  pub module: Ident,
  pub params: Vec<(Ident, Expr)>,
  pub name: Ident,
  pub ports: Vec<(Option<Ident>, Ident)>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ParamDecl {
  pub attrs: Vec<Attr>,
  pub kind: ValueKind,
  pub name: Ident,
  pub default: Expr,
  pub ranges: Vec<RangeSpec>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct TableDecl {
  pub attrs: Vec<Attr>,
  pub name: Ident,
  pub values: Vec<Expr>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum RangeSpec {
  From {
    low: Expr,
    low_inclusive: bool,
    high: Expr,
    high_inclusive: bool,
  },
  Exclude(Expr),
}

#[derive(Clone, Debug, PartialEq)]
pub struct Access {
  pub nature: Ident,
  pub a: Ident,
  pub b: Option<Ident>,
  pub span: Span,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Stmt {
  Block(Vec<Stmt>),
  Assign {
    target: Ident,
    value: Expr,
  },
  Contribute {
    access: Access,
    value: Expr,
  },
  If {
    condition: Expr,
    then: Box<Stmt>,
    otherwise: Option<Box<Stmt>>,
  },
  Case {
    subject: Expr,
    arms: Vec<CaseArm>,
  },
  Task {
    name: Ident,
    args: Vec<Expr>,
  },
  Drive {
    target: LValue,
    nonblocking: bool,
    delay: Option<Expr>,
    value: Expr,
  },
  Delay {
    delay: Expr,
    body: Box<Stmt>,
  },
  Wait {
    events: Option<Vec<EventExpr>>,
    body: Box<Stmt>,
    span: Span,
  },
  For {
    init: Box<Stmt>,
    condition: Expr,
    step: Box<Stmt>,
    body: Box<Stmt>,
  },
  Forever(Box<Stmt>),
  Empty,
}

#[derive(Clone, Debug, PartialEq)]
pub struct CaseArm {
  pub labels: Vec<Expr>,
  pub body: Stmt,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UnaryOp {
  Plus,
  Neg,
  Not,
  BitNot,
  ReduceAnd,
  ReduceOr,
  ReduceXor,
  ReduceNand,
  ReduceNor,
  ReduceXnor,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BinaryOp {
  Or,
  And,
  BitOr,
  BitXor,
  BitXnor,
  BitAnd,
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
pub struct Expr {
  pub kind: ExprKind,
  pub span: Span,
}

#[derive(Clone, Debug, PartialEq)]
pub enum ExprKind {
  Number(f64),
  Bits { value: Logic, sized: bool },
  Str(String),
  Name(String),
  Macro(String),
  System { name: String, args: Vec<Expr> },
  Call { name: Ident, args: Vec<Expr> },
  Unary(UnaryOp, Box<Expr>),
  Binary(BinaryOp, Box<Expr>, Box<Expr>),
  Ternary(Box<Expr>, Box<Expr>, Box<Expr>),
  Index(Ident, Box<Expr>),
  Slice(Ident, Box<Expr>, Box<Expr>),
  Concat(Vec<Expr>),
  Repeat(Box<Expr>, Vec<Expr>),
}
