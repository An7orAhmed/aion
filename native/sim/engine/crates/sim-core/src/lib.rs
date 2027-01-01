pub mod circuit;
pub mod digital;
pub mod library;
pub mod linalg;
mod mcu;
pub mod native;
pub mod netlist;
pub mod newton;
pub mod op;
pub mod sparse;
pub mod tran;

pub use circuit::Circuit;
pub use library::Library;
pub use netlist::Netlist;
pub use op::{OpOptions, OpResult};
pub use tran::{Method, TranOptions, TranResult};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
