pub mod ast;
pub mod compile;
pub mod diagnostic;
pub mod digital;
pub mod flatten;
pub mod ir;
pub mod lexer;
pub mod limit;
pub mod logic;
pub mod model;
pub mod parser;
pub mod units;
pub mod vm;

pub use compile::{compile, compile_with, parse};
pub use ast::Module as ModuleAst;
pub use diagnostic::Diagnostic;
pub use model::{Model, ModelInfo};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
