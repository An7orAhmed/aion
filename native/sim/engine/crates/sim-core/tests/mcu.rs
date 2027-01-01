use std::fs;
use std::path::PathBuf;

use serde_json::{Value, json};
use sim_core::tran::Transient;
use sim_core::{Circuit, Library, Netlist, TranOptions};

const FIRMWARE: &str = "../mcu-avr/tests/firmware";

fn library() -> Library {
  let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../library/models");
  let sources: Vec<String> = fs::read_dir(dir)
    .unwrap()
    .map(|entry| entry.unwrap().path())
    .filter(|path| path.extension().is_some_and(|ext| ext == "vams"))
    .map(|path| fs::read_to_string(path).unwrap())
    .collect();
  Library::from_sources(sources.iter().map(String::as_str)).unwrap()
}

fn firmware(name: &str) -> String {
  fs::read_to_string(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(FIRMWARE).join(name)).unwrap()
}

fn board(hex: &str, wiring: &[(&str, &str)]) -> Value {
  let supply = [("vcc", "vcc"), ("avcc", "vcc"), ("gnd", "0"), ("agnd", "0")];
  let ports = ["pd0", "pd1", "pd2", "pd3", "pd4", "pd5", "pd6", "pd7", "pb0", "pb1", "pb2", "pb3", "pb4", "pb5"]
    .into_iter()
    .chain(["pc0", "pc1", "pc2", "pc3", "pc4", "pc5", "pb6", "pb7", "pc6", "vcc", "gnd", "avcc", "aref", "agnd"]);
  let nodes: Vec<String> = ports
    .map(|pin| {
      wiring
        .iter()
        .chain(supply.iter())
        .find(|(name, _)| *name == pin)
        .map_or(format!("U1_{pin}"), |(_, net)| net.to_string())
    })
    .collect();
  json!({ "name": "U1", "model": "atmega328p", "nodes": nodes, "firmware": hex })
}

fn session(instances: Vec<Value>, tstop: f64) -> Transient {
  let supply = json!({ "name": "PWR", "model": "power", "nodes": ["vcc"], "params": { "v": 5 } });
  let instances: Vec<Value> = instances.into_iter().chain([supply]).collect();
  let netlist: Netlist = serde_json::from_value(json!({ "instances": instances })).unwrap();
  let circuit = Circuit::build(&netlist, &library(), 300.15).unwrap();
  let options = TranOptions { tstop, tmax: 1e-3, ..TranOptions::default() };
  Transient::new(circuit, &options).unwrap()
}

fn node(run: &Transient, net: &str) -> f64 {
  let index = run.circuit().names.iter().position(|name| name == net).unwrap();
  run.solution()[index]
}

fn run_to(run: &mut Transient, time: f64) {
  while run.time() < time && !run.done() {
    run.step().unwrap();
  }
}

#[test]
fn blink_drives_led() {
  let instances = vec![
    board(&firmware("blink.hex"), &[("pb5", "led_a")]),
    json!({ "name": "R1", "model": "resistor", "nodes": ["led_a", "led_k"], "params": { "r": 220 } }),
    json!({ "name": "D1", "model": "led", "nodes": ["led_k", "0"] }),
  ];
  let mut run = session(instances, 2.2);
  let mut highs = Vec::new();
  let mut last = false;
  while !run.done() {
    run.step().unwrap();
    let high = node(&run, "led_a") > 2.5;
    if high && !last {
      highs.push(run.time());
    }
    last = high;
  }
  assert!(highs.len() >= 2, "{highs:?}");
  assert!((highs[1] - highs[0] - 1.0).abs() < 0.01, "{highs:?}");
}

#[test]
fn button_input_and_serial() {
  let instances = vec![
    board(&firmware("button_led.hex"), &[("pd2", "btn"), ("pb5", "led")]),
    json!({ "name": "S1", "model": "switch_spst", "nodes": ["btn", "0"], "params": { "on": 0 } }),
  ];
  let mut run = session(instances, 1.0);
  run_to(&mut run, 0.02);
  assert!(node(&run, "btn") > 4.5);
  assert!(node(&run, "led") < 0.5);
  run.set_param("S1", "on", 1.0).unwrap();
  run_to(&mut run, 0.04);
  assert!(node(&run, "led") > 4.5);
}

#[test]
fn serial_round_trip_and_adc() {
  let instances = vec![
    board(&firmware("serial_echo.hex"), &[]),
  ];
  let mut run = session(instances, 2.0);
  run_to(&mut run, 0.1);
  let text: String = run.take_serial().into_iter().map(|(_, bytes)| String::from_utf8(bytes).unwrap()).collect();
  assert_eq!(text, "Hello from AVR\r\n");
  assert_eq!(run.serial_bauds(), vec![("U1".to_string(), 9615)]);
  run.serial_input("U1", b"k").unwrap();
  run_to(&mut run, 0.2);
  let text: String = run.take_serial().into_iter().map(|(_, bytes)| String::from_utf8(bytes).unwrap()).collect();
  assert_eq!(text, "Got k\r\n");

  let instances = vec![
    board(&firmware("pot_pwm.hex"), &[("pc0", "pot")]),
    json!({ "name": "V1", "model": "vsource", "nodes": ["pot", "0"], "params": { "dc": 1.25 } }),
  ];
  let mut run = session(instances, 1.0);
  run_to(&mut run, 0.1);
  let text: String = run.take_serial().into_iter().map(|(_, bytes)| String::from_utf8(bytes).unwrap()).collect();
  assert_eq!(text.lines().next().unwrap().trim(), "256");
}

fn serial_text(run: &mut Transient) -> String {
  run.take_serial().into_iter().map(|(_, bytes)| String::from_utf8(bytes).unwrap()).collect()
}

fn screen(run: &Transient, device: &str) -> String {
  let devices = &run.circuit().devices;
  let index = devices.iter().position(|item| item.name == device).unwrap();
  let start: usize = devices[..index].iter().map(|item| item.model.ports.len() + item.model.outputs.len() + item.native_outputs).sum();
  let target = &devices[index];
  let first = start + target.model.ports.len() + target.model.outputs.len();
  run.terminals()[first..first + target.native_outputs].iter().map(|&code| code as u8 as char).collect()
}

fn bus_part(name: &str, model: &str, params: Value) -> Value {
  json!({ "name": name, "model": model, "nodes": ["sda", "scl", "vcc", "0"], "params": params })
}

fn bus_board(hex: &str) -> Value {
  board(&firmware(hex), &[("pc4", "sda"), ("pc5", "scl")])
}

#[test]
fn lcd_shows_text() {
  let lcd_nodes = ["rs", "0", "en", "0", "0", "0", "0", "db4", "db5", "db6", "db7", "0", "vcc", "0", "bl", "0"];
  let instances = vec![
    board(
      &firmware("lcd_hello.hex"),
      &[("pb4", "rs"), ("pb3", "en"), ("pd5", "db4"), ("pd4", "db5"), ("pd3", "db6"), ("pd2", "db7")],
    ),
    json!({ "name": "LCD1", "model": "lcd_char", "nodes": lcd_nodes }),
    json!({ "name": "R1", "model": "resistor", "nodes": ["vcc", "bl"], "params": { "r": 100 } }),
  ];
  let mut run = session(instances, 2.0);
  run_to(&mut run, 1.3);
  let text = screen(&run, "LCD1");
  assert_eq!(&text[..16], "Hello, KitSim!  ");
  assert_eq!(text[16..].trim_end(), "Up 1 s");
}

#[test]
fn eeprom_write_and_read() {
  let instances = vec![bus_board("eeprom_rw.hex"), bus_part("U2", "memory", json!({}))];
  let mut run = session(instances, 0.2);
  run_to(&mut run, 0.15);
  assert_eq!(serial_text(&mut run), "Read: KitSim\r\n");
}

#[test]
fn rtc_reports_time() {
  let instances = vec![bus_board("rtc_clock.hex"), bus_part("U2", "rtc", json!({}))];
  let mut run = session(instances, 1.2);
  run_to(&mut run, 1.1);
  let text = serial_text(&mut run);
  let lines: Vec<&str> = text.lines().collect();
  assert_eq!(lines[0], "2026-01-01 12:00:00", "{text}");
  assert_eq!(lines[1], "2026-01-01 12:00:01", "{text}");
}

#[test]
fn lm75_reports_temperature() {
  let instances = vec![bus_board("lm75_temp.hex"), bus_part("U2", "sensor_i2c", json!({ "value": 31.5 }))];
  let mut run = session(instances, 0.7);
  run_to(&mut run, 0.1);
  assert_eq!(serial_text(&mut run).lines().next().unwrap(), "31.5 C");
  run.set_param("U2", "value", 20.0).unwrap();
  run_to(&mut run, 0.6);
  assert_eq!(serial_text(&mut run).lines().last().unwrap(), "20.0 C");
}

#[test]
fn sonar_measures_distance() {
  let instances = vec![
    board(&firmware("sonar_range.hex"), &[("pb2", "trig"), ("pb1", "echo")]),
    json!({ "name": "U2", "model": "ultrasonic", "nodes": ["trig", "echo", "vcc", "0"], "params": { "value": 25 } }),
  ];
  let mut run = session(instances, 0.2);
  run_to(&mut run, 0.05);
  let text = serial_text(&mut run);
  let reading: u32 = text.lines().next().unwrap().trim_end_matches(" cm").parse().unwrap();
  assert!((99..=101).contains(&reading), "{text}");
}

#[test]
fn spi_shift_register_leds() {
  let qs = ["q1", "q2", "q3", "q4", "q5", "q6", "q7", "0", "qhs", "vcc", "sck", "latch", "0", "mosi", "q0", "vcc"];
  let instances = vec![
    board(&firmware("shift_leds.hex"), &[("pb2", "latch"), ("pb3", "mosi"), ("pb5", "sck")]),
    json!({ "name": "U2", "model": "ic74595", "nodes": qs }),
  ];
  let mut run = session(instances, 0.6);
  let mut seen = Vec::new();
  for step in 0..3 {
    run_to(&mut run, 0.1 + 0.2 * step as f64);
    let lit: Vec<usize> = (0..8).filter(|bit| node(&run, &format!("q{bit}")) > 2.5).collect();
    seen.push(lit);
  }
  assert_eq!(seen, vec![vec![0], vec![1], vec![2]]);
}

fn native_values(run: &Transient, device: &str) -> Vec<f64> {
  let devices = &run.circuit().devices;
  let index = devices.iter().position(|item| item.name == device).unwrap();
  let start: usize = devices[..index].iter().map(|item| item.model.ports.len() + item.model.outputs.len() + item.native_outputs).sum();
  let target = &devices[index];
  let first = start + target.model.ports.len() + target.model.outputs.len();
  run.terminals()[first..first + target.native_outputs].to_vec()
}

#[test]
fn matrix_clock_shows_time() {
  let mut instances = vec![board(&firmware("matrix_clock.hex"), &[("pc4", "sda"), ("pc5", "scl"), ("pb3", "mosi"), ("pb5", "sck"), ("pb2", "cs")])];
  instances.push(bus_part("U2", "rtc", json!({})));
  instances.push(json!({ "name": "DS1", "model": "dot_matrix", "nodes": ["mosi", "cs", "sck", "dout", "vcc", "0"], "params": { "rows": 1, "cols": 5 } }));
  let mut run = session(instances, 0.4);
  run_to(&mut run, 0.3);
  let pixels = native_values(&run, "DS1");
  assert_eq!(pixels.len(), 16 * 48);
  let lit = |x: usize, y: usize| pixels[y * 48 + x] > 0.0;
  let row = |y: usize| -> String { (0..48).map(|x| if lit(x, y) { '#' } else { '.' }).collect() };
  let picture: Vec<String> = (0..16).map(row).collect();
  let text = picture.join("\n");
  assert!(lit(16, 2) && lit(16, 4) && !lit(16, 3) && lit(30, 2), "{text}");
  assert_eq!(&picture[6][4..15], ".###..#####", "{text}");
  assert!(lit(16, 15) && lit(30, 15) && !lit(16, 14), "{text}");
}

fn screen_of(run: &mut Transient, device: &str) -> sim_core::native::Screen {
  let index = run.circuit().devices.iter().position(|item| item.name == device).unwrap();
  run.take_screens().into_iter().find(|(owner, _)| *owner == index).map(|(_, screen)| screen).unwrap()
}

#[test]
fn tft_shows_color_bars() {
  let instances = vec![
    board(&firmware("tft_demo.hex"), &[("pb2", "cs"), ("pb1", "dc"), ("pb0", "rst"), ("pb3", "mosi"), ("pb5", "sck")]),
    json!({ "name": "TFT1", "model": "tft", "nodes": ["cs", "dc", "mosi", "sck", "rst", "bl", "vcc", "0"], "params": { "driver": 1, "size": 1 } }),
  ];
  let mut run = session(instances, 0.5);
  run_to(&mut run, 0.4);
  let screen = screen_of(&mut run, "TFT1");
  assert_eq!((screen.width, screen.height), (128, 160));
  let at = |x: usize, y: usize| screen.pixels[y * 128 + x];
  assert_eq!(at(8, 20), 0xFF00_00FF);
  assert_eq!(at(120, 20), 0xFFFF_FFFF);
  assert_eq!(at(80, 20), 0xFFFF_0000);
  assert_eq!(at(64, 70), 0xFF00_0000);
}

#[test]
fn glcd_draws_frame_and_wave() {
  let mut wiring: Vec<(String, String)> = (0..8).map(|bit| (format!("pd{bit}"), format!("d{bit}"))).collect();
  wiring.extend([("pc0", "rs"), ("pc1", "e"), ("pc2", "cs1"), ("pc3", "cs2")].map(|(pin, net)| (pin.to_string(), net.to_string())));
  let wiring: Vec<(&str, &str)> = wiring.iter().map(|(pin, net)| (pin.as_str(), net.as_str())).collect();
  let nodes = ["rs", "0", "e", "d0", "d1", "d2", "d3", "d4", "d5", "d6", "d7", "cs1", "cs2", "vcc", "0", "0", "vcc", "0", "bl", "0"];
  let instances = vec![
    board(&firmware("glcd_demo.hex"), &wiring),
    json!({ "name": "LCD1", "model": "glcd", "nodes": nodes }),
    json!({ "name": "R1", "model": "resistor", "nodes": ["vcc", "bl"], "params": { "r": 100 } }),
  ];
  let mut run = session(instances, 0.3);
  run_to(&mut run, 0.2);
  let screen = screen_of(&mut run, "LCD1");
  let lit = |x: usize, y: usize| screen.pixels[y * 128 + x] == 0xFFFF_FFFF;
  assert!(lit(0, 0) && lit(127, 63) && lit(64, 0) && lit(0, 40));
  assert!(lit(64, 29) && !lit(10, 10) && !lit(64, 40));
}

#[test]
fn an_endless_run_keeps_the_short_pulses_of_an_lcd() {
  let lcd_nodes = ["rs", "0", "en", "0", "0", "0", "0", "db4", "db5", "db6", "db7", "0", "vcc", "0", "bl", "0"];
  let instances = [
    board(
      &firmware("lcd_hello.hex"),
      &[("pb4", "rs"), ("pb3", "en"), ("pd5", "db4"), ("pd4", "db5"), ("pd3", "db6"), ("pd2", "db7")],
    ),
    json!({ "name": "LCD1", "model": "lcd_char", "nodes": lcd_nodes }),
    json!({ "name": "PWR", "model": "power", "nodes": ["vcc"], "params": { "v": 5 } }),
  ];
  let netlist: Netlist = serde_json::from_value(json!({ "instances": instances })).unwrap();
  let circuit = Circuit::build(&netlist, &library(), 300.15).unwrap();
  let options = TranOptions { tstop: 1e6, tstep: 1e-3, tmax: 1e-3, endless: true, ..TranOptions::default() };
  let mut run = Transient::new(circuit, &options).unwrap();
  run_to(&mut run, 0.2);
  assert_eq!(&screen(&run, "LCD1")[..16], "Hello, KitSim!  ");
}
