use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

use serde_json::{Value, json};
use sim_core::op::{OpOptions, OpResult, solve_op};
use sim_core::tran::solve_tran;
use sim_core::{Circuit, Library, Netlist, TranOptions, TranResult};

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

fn circuit(instances: Vec<Value>) -> Circuit {
  let netlist: Netlist = serde_json::from_value(json!({ "instances": instances })).unwrap();
  Circuit::build(&netlist, &library(), 300.15).unwrap()
}

fn source(net: &str, volts: f64) -> Value {
  json!({ "name": format!("V_{net}"), "model": "vsource", "nodes": [net, "0"], "params": { "dc": volts } })
}

fn resistor(name: &str, a: &str, b: &str, ohms: f64) -> Value {
  json!({ "name": name, "model": "resistor", "nodes": [a, b], "params": { "r": ohms } })
}

fn part(name: &str, model: &str, nodes: &[&str], params: Value) -> Value {
  json!({ "name": name, "model": model, "nodes": nodes, "params": params })
}

fn op(instances: Vec<Value>) -> OpResult {
  solve_op(circuit(instances), &OpOptions::default()).unwrap()
}

fn tran(instances: Vec<Value>, tstop: f64) -> TranResult {
  solve_tran(circuit(instances), &TranOptions { tstop, ..TranOptions::default() }).unwrap()
}

fn value_at(result: &TranResult, net: &str, time: f64) -> f64 {
  let index = result.times.iter().position(|&at| at >= time).unwrap();
  result.nodes[net][index]
}

fn outputs<'a>(result: &'a OpResult, device: &str) -> &'a BTreeMap<String, f64> {
  &result.outputs[device]
}

#[test]
fn seven_segment_lights_driven_segments() {
  for (kind, com, drive) in [(0, 0.0, 5.0), (1, 5.0, 0.0)] {
    let segments = ["a", "b", "c", "d", "e", "f", "g", "dp"];
    let mut instances = vec![source("com", com), source("drive", drive), source("idle", com)];
    for (index, segment) in segments.iter().enumerate() {
      let feed = if index % 2 == 0 { "drive" } else { "idle" };
      instances.push(resistor(&format!("R{index}"), feed, segment, 220.0));
    }
    let mut nodes = segments.to_vec();
    nodes.push("com");
    instances.push(part("DS1", "seven_segment", &nodes, json!({ "type": kind })));
    let result = op(instances);
    let glow = outputs(&result, "DS1");
    for (index, segment) in segments.iter().enumerate() {
      let level = glow[&format!("glow_{segment}")];
      if index % 2 == 0 {
        assert!(level > 0.9, "type {kind} {segment}: {level}");
      } else {
        assert!(level < 0.01, "type {kind} {segment}: {level}");
      }
    }
  }
}

#[test]
fn led_matrix_lights_one_dot() {
  let rows: Vec<String> = (1..=8).map(|row| format!("r{row}")).collect();
  let cols: Vec<String> = (1..=8).map(|col| format!("c{col}")).collect();
  let mut instances = vec![source("on", 5.0), resistor("R1", "on", "r2", 330.0)];
  for row in rows.iter().filter(|row| *row != "r2") {
    instances.push(source(row, 0.0));
  }
  for col in &cols {
    instances.push(source(col, if col == "c5" { 0.0 } else { 5.0 }));
  }
  let nodes: Vec<&str> = rows.iter().chain(&cols).map(String::as_str).collect();
  instances.push(part("DS1", "led_matrix", &nodes, json!({})));
  let result = op(instances);
  let glow = outputs(&result, "DS1");
  for row in 0..8 {
    for col in 0..8 {
      let level = glow[&format!("glow_{row}{col}")];
      if (row, col) == (1, 4) {
        assert!(level > 0.9, "lit dot: {level}");
      } else {
        assert!(level < 0.01, "dot {row}{col}: {level}");
      }
    }
  }
}

#[test]
fn dc_motor_speed_follows_load() {
  for (load, rpm) in [(0.0, 6000.0), (50.0, 3000.0)] {
    let result = op(vec![source("p", 6.0), part("M1", "dc_motor", &["p", "0"], json!({ "load": load }))]);
    let speed = outputs(&result, "M1")["rpm"];
    assert!((speed - rpm).abs() < 5.0, "load {load}: {speed}");
  }
  let reverse = op(vec![source("p", -6.0), part("M1", "dc_motor", &["p", "0"], json!({}))]);
  assert!((outputs(&reverse, "M1")["rpm"] + 6000.0).abs() < 5.0);
}

#[test]
fn dc_motor_spins_up_and_turns() {
  let step = json!({ "name": "V_p", "model": "vsource", "nodes": ["p", "0"],
    "params": { "wave": 2, "dc": 0, "level": 6, "rise": "10u", "fall": "10u", "width": 1, "period": 0, "delay": "10m" } });
  let result = tran(vec![step, part("M1", "dc_motor", &["p", "0"], json!({}))], 0.3);
  assert!(value_at(&result, "M1.w", 0.009).abs() < 1e-6);
  let early = value_at(&result, "M1.w", 0.015);
  assert!(early > 0.05 && early < 0.6, "early {early}");
  let speed = value_at(&result, "M1.w", 0.3);
  assert!(speed > 0.95, "speed {speed}");
  let turns = value_at(&result, "M1.th", 0.3);
  assert!(turns > 20.0 && turns < 30.0, "turns {turns}");
}

#[test]
fn servo_moves_to_pulse_angle() {
  for (width, angle) in [(1e-3, 0.0), (1.5e-3, 90.0), (2e-3, 180.0)] {
    let pulse = json!({ "name": "V_sig", "model": "vsource", "nodes": ["sig", "0"],
      "params": { "wave": 2, "dc": 0, "level": 5, "rise": "1u", "fall": "1u", "width": width, "period": "20m", "delay": 0 } });
    let result = tran(vec![source("vcc", 5.0), pulse, part("M1", "servo", &["vcc", "0", "sig"], json!({}))], 1.2);
    let reached = value_at(&result, "M1.a", 1.2);
    assert!((reached - angle).abs() < 4.0, "width {width}: {reached}");
  }
}

#[test]
fn stepper_holds_and_steps() {
  let result = op(vec![source("a", 5.0), source("b", 0.0), part("M1", "stepper_motor", &["a", "0", "b", "0"], json!({}))]);
  assert!(outputs(&result, "M1")["angle"].abs() < 1e-6);
  let coil = |net: &str, points: Value| json!({ "name": format!("V_{net}"), "model": "vsource", "nodes": [net, "0"], "params": { "wave": 3, "points": points } });
  let phase_a = json!([0, 5, "19.9m", 5, "20m", 0, "39.9m", 0, "40m", -5, "59.9m", -5, "60m", 0, "79.9m", 0, "80m", 5]);
  let phase_b = json!([0, 0, "19.9m", 0, "20m", 5, "39.9m", 5, "40m", 0, "59.9m", 0, "60m", -5, "79.9m", -5, "80m", 0]);
  let stepped = tran(
    vec![coil("a", phase_a), coil("b", phase_b), part("M1", "stepper_motor", &["a", "0", "b", "0"], json!({}))],
    0.1,
  );
  let degrees = |time: f64| value_at(&stepped, "M1.e", time) / 50.0 * 180.0 / std::f64::consts::PI;
  for (time, expected) in [(0.019, 0.0), (0.039, 1.8), (0.059, 3.6), (0.079, 5.4), (0.099, 7.2)] {
    assert!((degrees(time) - expected).abs() < 0.1, "t {time}: {}", degrees(time));
  }
}

#[test]
fn solenoid_pulls_in_above_threshold() {
  for (volts, stroke) in [(12.0, 1.0), (4.0, 0.0)] {
    let result = op(vec![source("p", volts), part("L1", "solenoid", &["p", "0"], json!({}))]);
    let reached = outputs(&result, "L1")["stroke"];
    assert!((reached - stroke).abs() < 1e-3, "{volts} V: {reached}");
  }
}

#[test]
fn photoresistor_follows_light() {
  for (light, ohms) in [(100.0, 10e3 * 10f64.powf(-2.1)), (0.0, 1.0 / (1.0 / (10e3 * 10f64.powf(1.4)) + 1e-6))] {
    let result = op(vec![
      source("vcc", 5.0),
      part("R1", "photoresistor", &["vcc", "mid"], json!({ "light": light })),
      resistor("R2", "mid", "0", 10e3),
    ]);
    let expected = 5.0 * 10e3 / (10e3 + ohms);
    assert!((result.nodes["mid"] - expected).abs() < 1e-3, "light {light}: {}", result.nodes["mid"]);
  }
}

#[test]
fn photodiode_current_follows_light() {
  for light in [0.0, 50.0, 100.0] {
    let result = op(vec![
      source("vcc", 5.0),
      part("D1", "photodiode", &["out", "vcc"], json!({ "light": light })),
      resistor("R1", "out", "0", 10e3),
    ]);
    let expected = 100e-6 * light / 100.0 * 10e3;
    assert!((result.nodes["out"] - expected).abs() < 1e-3, "light {light}: {}", result.nodes["out"]);
  }
}

#[test]
fn optocoupler_switches_output() {
  for (drive, low) in [(5.0, true), (0.0, false)] {
    let result = op(vec![
      source("in", drive),
      source("vcc", 5.0),
      resistor("R1", "in", "a", 470.0),
      resistor("R2", "vcc", "c", 1e3),
      part("U1", "optocoupler", &["a", "0", "c", "0"], json!({})),
    ]);
    let vc = result.nodes["c"];
    if low {
      assert!(vc < 0.4, "on: {vc}");
    } else {
      assert!(vc > 4.9, "off: {vc}");
    }
  }
}

#[test]
fn ssr_switches_load() {
  for (drive, on) in [(5.0, true), (0.0, false)] {
    let result = op(vec![
      source("in", drive),
      source("mains", 12.0),
      resistor("R1", "in", "p", 330.0),
      resistor("R2", "mains", "l1", 10.0),
      part("K1", "ssr", &["p", "0", "l1", "0"], json!({})),
    ]);
    let current = (12.0 - result.nodes["l1"]) / 10.0;
    let expected = if on { 12.0 / 10.1 } else { 0.0 };
    assert!((current - expected).abs() < 1e-3, "drive {drive}: {current}");
  }
}

#[test]
fn analog_sensor_scales_reading() {
  for (value, expected) in [(0.0, 0.5), (25.0, 1.5), (100.0, 4.5)] {
    let result = op(vec![source("vcc", 5.0), part("U1", "sensor_analog", &["vcc", "0", "out"], json!({ "value": value }))]);
    assert!((result.nodes["out"] - expected).abs() < 1e-6, "value {value}: {}", result.nodes["out"]);
  }
}

#[test]
fn detector_drives_output() {
  for (detected, polarity, expected) in [(1, 0, 5.0), (0, 0, 0.0), (1, 1, 0.0), (0, 1, 5.0)] {
    let result = op(vec![
      source("vcc", 5.0),
      part("U1", "sensor_switch", &["vcc", "0", "out"], json!({ "detected": detected, "polarity": polarity })),
    ]);
    assert!((result.nodes["out"] - expected).abs() < 1e-6, "{detected} {polarity}: {}", result.nodes["out"]);
  }
}

#[test]
fn rotary_encoder_counts_in_gray_code() {
  let states: Vec<(bool, bool)> = (0..6)
    .map(|pos| {
      let result = op(vec![
        source("vcc", 5.0),
        resistor("RA", "vcc", "a", 10e3),
        resistor("RB", "vcc", "b", 10e3),
        resistor("RS", "vcc", "sw", 10e3),
        part("SW1", "rotary_encoder", &["0", "a", "b", "sw"], json!({ "pos": pos })),
      ]);
      assert!(result.nodes["sw"] > 4.9);
      (result.nodes["a"] < 0.1, result.nodes["b"] < 0.1)
    })
    .collect();
  assert_eq!(states, [(false, false), (true, false), (true, true), (false, true), (false, false), (true, false)]);
}

#[test]
fn floating_resistor_solves_to_zero() {
  let result = op(vec![resistor("R1", "n1", "n2", 1000.0)]);
  assert!(result.nodes["n1"].abs() < 1e-9 && result.nodes["n2"].abs() < 1e-9);
  let swept = tran(vec![resistor("R1", "n1", "n2", 1000.0)], 1e-3);
  assert!(swept.nodes["n1"].iter().all(|value| value.abs() < 1e-9));
}

#[test]
fn floating_source_loop_still_solves() {
  let result = op(vec![
    json!({ "name": "V1", "model": "vsource", "nodes": ["p", "n"], "params": { "dc": 5.0 } }),
    resistor("R1", "p", "n", 1000.0),
  ]);
  assert!((result.nodes["p"] - result.nodes["n"] - 5.0).abs() < 1e-6);
}
