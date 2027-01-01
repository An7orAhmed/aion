mod cpu;
mod decode;
mod hex;
mod io;
mod timer;

pub use cpu::{AVR_CHIPS, Avr, AvrChip, CLOCK, Drive, PIN_COUNT, Program, pin_port};
pub use decode::{Op, decode};
pub use hex::parse_hex;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
