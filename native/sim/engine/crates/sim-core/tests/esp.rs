use std::fs;
use std::path::PathBuf;

use serde_json::{Value, json};
use sim_core::tran::Transient;
use sim_core::{Circuit, Library, Netlist, TranOptions};

const ESP32_PORTS: [&str; 30] = [
  "io0", "io1", "io2", "io3", "io4", "io5", "io12", "io13", "io14", "io15", "io16", "io17", "io18", "io19", "io21", "io22", "io23", "io25", "io26", "io27", "io32",
  "io33", "io34", "io35", "io36", "io39", "vin", "v3", "gnd", "en",
];
const ESP8266_PORTS: [&str; 16] = ["d0", "d1", "d2", "d3", "d4", "d5", "d6", "d7", "d8", "rx", "tx", "a0", "vin", "v3", "gnd", "en"];
const HUB75_PORTS: [&str; 16] = ["r1", "g1", "b1", "r2", "g2", "b2", "a", "b", "c", "d", "e", "clk", "lat", "oe", "vcc", "gnd"];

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
  fs::read_to_string(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../mcu-xtensa/tests/firmware").join(name)).unwrap()
}

fn board(model: &str, ports: &[&str], hex: &str, wiring: &[(&str, &str)]) -> Value {
  let supply = [("vin", "vin"), ("gnd", "0")];
  let nodes: Vec<String> = ports
    .iter()
    .map(|pin| wiring.iter().chain(supply.iter()).find(|(name, _)| name == pin).map_or(format!("U1_{pin}"), |(_, net)| net.to_string()))
    .collect();
  json!({ "name": "U1", "model": model, "nodes": nodes, "firmware": hex })
}

fn session(instances: Vec<Value>, tstop: f64) -> Transient {
  let supply = json!({ "name": "PWR", "model": "power", "nodes": ["vin"], "params": { "v": 5 } });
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

fn serial_text(run: &mut Transient) -> String {
  run.take_serial().into_iter().map(|(_, bytes)| String::from_utf8_lossy(&bytes).into_owned()).collect()
}

fn run_until(run: &mut Transient, until: f64) {
  while run.time() < until {
    run.step().unwrap();
  }
}

fn run_watching(run: &mut Transient, until: f64) -> Option<sim_core::native::Screen> {
  let mut last = None;
  let mut next = run.time();
  while run.time() < until {
    run.step().unwrap();
    if run.time() >= next {
      next += 0.02;
      if let Some(picture) = screen(run) {
        last = Some(picture);
      }
    }
  }
  last
}

fn led_edges(run: &mut Transient, net: &str, until: f64) -> Vec<f64> {
  let mut found = Vec::new();
  let mut last = node(run, net) > 1.65;
  while run.time() < until {
    run.step().unwrap();
    let high = node(run, net) > 1.65;
    if high != last {
      found.push(run.time());
    }
    last = high;
  }
  found
}

fn demo(model: &str, ports: &[&str], hex: &str, led: &str, button: &str, name: &str) {
  let instances = vec![
    board(model, ports, hex, &[(led, "led"), (button, "btn")]),
    json!({ "name": "R1", "model": "resistor", "nodes": ["btn", "0"], "params": { "r": 1e9 } }),
  ];
  let mut run = session(instances, 3.0);
  let edges = led_edges(&mut run, "led", 2.2);
  let text = serial_text(&mut run);
  assert!(text.starts_with(&format!("{name} ready")), "{text}");
  assert!(text.contains("tick 500") && text.contains("tick 1000"), "{text}");
  assert!(edges.len() >= 3, "{edges:?}");
  let gap = edges[2] - edges[1];
  assert!((gap - 0.5).abs() < 0.01, "{edges:?}");
  run.serial_input("U1", b"hello").unwrap();
  run_until(&mut run, 2.4);
  assert!(serial_text(&mut run).contains("HELLO"));
}

#[test]
fn esp32_blinks_and_echoes() {
  demo("esp32", &ESP32_PORTS, &firmware("esp32_demo.hex"), "io2", "io0", "ESP32");
}

#[test]
fn esp8266_blinks_and_echoes() {
  demo("esp8266", &ESP8266_PORTS, &firmware("esp8266_demo.hex"), "d4", "d3", "ESP8266");
}

fn wall_clock(tstop: f64) -> Transient {
  let wiring = [
    ("io25", "r1"), ("io26", "g1"), ("io27", "b1"), ("io14", "r2"), ("io12", "g2"), ("io13", "b2"), ("io23", "a"), ("io19", "b"), ("io5", "c"),
    ("io17", "d"), ("io4", "lat"), ("io15", "oe"), ("io16", "clk"), ("io21", "sda"), ("io22", "scl"), ("io33", "set"), ("io18", "up"), ("io32", "down"),
  ];
  let panel: Vec<&str> = HUB75_PORTS.iter().map(|pin| match *pin {
    "vcc" => "vin",
    "gnd" => "0",
    "e" => "panel_e",
    other => other,
  }).collect();
  let mut instances = vec![
    board("esp32", &ESP32_PORTS, &firmware("esp32_wall_clock.hex"), &wiring),
    json!({ "name": "DS1", "model": "hub75", "nodes": panel, "params": { "size": 1 } }),
    json!({ "name": "U2", "model": "rtc", "nodes": ["sda", "scl", "v3", "0"], "params": { "start": 1 } }),
    json!({ "name": "R1", "model": "resistor", "nodes": ["v3", "sda"], "params": { "r": 4700 } }),
    json!({ "name": "R2", "model": "resistor", "nodes": ["v3", "scl"], "params": { "r": 4700 } }),
  ];
  for (name, net) in [("SW1", "set"), ("SW2", "up"), ("SW3", "down")] {
    instances.push(json!({ "name": name, "model": "button", "nodes": [net, "0"] }));
  }
  instances[0]["nodes"][27] = json!("v3");
  session(instances, tstop)
}

fn screen(run: &mut Transient) -> Option<sim_core::native::Screen> {
  let index = run.circuit().devices.iter().position(|item| item.name == "DS1").unwrap();
  run.take_screens().into_iter().find(|(owner, _)| *owner == index).map(|(_, screen)| screen)
}

fn lit(screen: &sim_core::native::Screen, x: usize, y: usize) -> u32 {
  screen.pixels[(y * 5 + 1) * screen.width + x * 5 + 1]
}

fn art(screen: &sim_core::native::Screen) -> Vec<String> {
  (0..16).map(|y| (0..32).map(|x| if lit(screen, x, y) != 0xFF1C_1C1C { '#' } else { '.' }).collect()).collect()
}

fn wait(run: &mut Transient, seconds: f64) {
  let until = run.time() + seconds;
  run_until(run, until);
}

fn press(run: &mut Transient, name: &str) {
  run.set_param(name, "pressed", 1.0).unwrap();
  wait(run, 0.08);
  run.set_param(name, "pressed", 0.0).unwrap();
  wait(run, 0.08);
}

#[test]
fn wall_clock_draws_time() {
  let mut run = wall_clock(5.0);
  let started = std::time::Instant::now();
  let picture = run_watching(&mut run, 4.2).expect("panel image");
  let elapsed = started.elapsed().as_secs_f64();
  let text = serial_text(&mut run);
  assert!(text.contains("KitSim wall clock"), "{text}");
  assert!(text.contains("Time 12:00:00  2026-01-01"), "{text}");
  assert_eq!((picture.width, picture.height), (160, 80));
  let rows = art(&picture);
  let drawn = rows.join("\n");
  let one: Vec<String> = (1..13).map(|y| rows[y][1..7].to_string()).collect();
  assert_eq!(one[0], "..##..", "{drawn}");
  assert_eq!(one[11], "######", "{drawn}");
  assert_eq!(&rows[1][18..24], ".####.", "{drawn}");
  assert_eq!(&rows[4][15..17], "##", "{drawn}");
  eprintln!("{drawn}\n4.2 s sim in {elapsed:.2} s");
}

#[test]
fn wall_clock_buttons_and_brightness() {
  let mut run = wall_clock(10.0);
  run_until(&mut run, 3.2);
  press(&mut run, "SW3");
  press(&mut run, "SW3");
  press(&mut run, "SW2");
  run.serial_input("U1", b"BRIGHT 8\r").unwrap();
  wait(&mut run, 0.2);
  press(&mut run, "SW1");
  let until = run.time() + 0.2;
  let picture = run_watching(&mut run, until).expect("menu image");
  press(&mut run, "SW1");
  press(&mut run, "SW1");
  press(&mut run, "SW2");
  for _ in 0..7 {
    press(&mut run, "SW1");
  }
  wait(&mut run, 0.3);
  let text = serial_text(&mut run);
  assert!(text.contains("Brightness 5/8") && text.contains("Brightness 4/8") && text.contains("Brightness 8/8"), "{text}");
  assert!(text.contains("Menu") && text.contains("Settings saved"), "{text}");
  assert!(text.contains("Time 13:00:00"), "{text}");
  let rows = art(&picture);
  assert!(rows[9].contains("###.###.###"), "{}", rows.join("\n"));
}

#[test]
fn wall_clock_commands_and_schedule() {
  let mut run = wall_clock(80.0);
  run_until(&mut run, 0.5);
  run.serial_input("U1", b"TIME 13:59:58\rAT 14:00 Tea break\rLIST\r").unwrap();
  run_until(&mut run, 3.5);
  run.serial_input("U1", b"TIME\r").unwrap();
  run_until(&mut run, 3.6);
  let text = serial_text(&mut run);
  assert!(text.contains("Time 13:59:58"), "{text}");
  assert!(text.contains("Time 14:00:0"), "{text}");
  assert!(text.contains("Scheduled") && text.contains("14:00 Tea break"), "{text}");
  assert!(text.contains("Alert: Tea break"), "{text}");
}

#[test]
fn wall_clock_night_brightness_override() {
  let mut run = wall_clock(10.0);
  run_until(&mut run, 3.3);
  run.serial_input("U1", b"TIME 03:15:00\r").unwrap();
  let mut peaks = Vec::new();
  for level in [&b""[..], &b"BRIGHT 8\r"[..]] {
    run.serial_input("U1", level).unwrap();
    wait(&mut run, 2.0);
    let until = run.time() + 0.1;
    let picture = run_watching(&mut run, until).expect("panel image");
    let peak = (1..13).flat_map(|y| (0..32).map(move |x| (x, y))).map(|(x, y)| {
      let pixel = lit(&picture, x, y);
      if pixel == 0xFF1C_1C1C { 0 } else { (pixel & 0xFF).max(pixel >> 8 & 0xFF) }
    }).max().unwrap();
    peaks.push(peak);
  }
  assert!(peaks[0] > 90, "{peaks:?}");
  assert!(peaks[1] > 220, "{peaks:?}");
}
