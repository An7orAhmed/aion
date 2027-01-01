use std::fs;
use std::path::PathBuf;

use sim_core::op::{OpOptions, solve_op};
use sim_core::tran::solve_tran;
use sim_core::{Circuit, Library, Netlist, OpResult, TranOptions, TranResult};

fn library() -> Library {
  let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../library/models");
  let sources: Vec<String> = fs::read_dir(dir)
    .unwrap()
    .map(|entry| entry.unwrap().path())
    .filter(|path| path.extension().is_some_and(|ext| ext == "vams"))
    .map(|path| fs::read_to_string(path).unwrap())
    .collect();
  Library::from_sources(sources.iter().map(String::as_str)).unwrap_or_else(|(index, errors)| panic!("{index}: {errors:?}"))
}

fn circuit(instances: &str) -> Circuit {
  let netlist: Netlist =
    serde_json::from_str(&format!(r#"{{"instances":[{instances}]}}"#)).unwrap();
  Circuit::build(&netlist, &library(), 300.15).unwrap()
}

fn op(instances: &str) -> OpResult {
  solve_op(circuit(instances), &OpOptions::default()).unwrap()
}

fn tran(instances: &str, tstop: f64, tstep: f64, uic: bool) -> TranResult {
  solve_tran(
    circuit(instances),
    &TranOptions {
      tstop,
      tstep,
      uic,
      ..TranOptions::default()
    },
  )
  .unwrap()
}

fn near(got: f64, want: f64, tolerance: f64) {
  assert!((got - want).abs() <= tolerance, "got {got}, want {want}");
}

fn crossings(times: &[f64], values: &[f64], level: f64, rising: bool) -> Vec<f64> {
  times
    .windows(2)
    .zip(values.windows(2))
    .filter(|(_, pair)| {
      if rising {
        pair[0] < level && pair[1] >= level
      } else {
        pair[0] > level && pair[1] <= level
      }
    })
    .map(|(time, pair)| time[0] + (time[1] - time[0]) * (level - pair[0]) / (pair[1] - pair[0]))
    .collect()
}

const SUPPLIES: &str = r#"{"name":"VP","model":"vsource","nodes":["vcc","0"],"params":{"dc":15}},
  {"name":"VN","model":"vsource","nodes":["0","vee"],"params":{"dc":15}}"#;

#[test]
fn opamp_inverting_amplifier_has_gain_minus_ten() {
  let result = op(&format!(
    r#"{SUPPLIES},
      {{"name":"V1","model":"vsource","nodes":["in","0"],"params":{{"dc":0.5}}}},
      {{"name":"R1","model":"resistor","nodes":["in","n"],"params":{{"r":"1k"}}}},
      {{"name":"R2","model":"resistor","nodes":["n","out"],"params":{{"r":"10k"}}}},
      {{"name":"RL","model":"resistor","nodes":["out","0"],"params":{{"r":"10k"}}}},
      {{"name":"U1","model":"opamp","nodes":["0","n","out","vcc","vee"]}}"#
  ));
  near(result.nodes["out"], -5.0, 0.01);
}

#[test]
fn opamp_open_loop_saturates_near_rail() {
  let result = op(&format!(
    r#"{SUPPLIES},
      {{"name":"V1","model":"vsource","nodes":["in","0"],"params":{{"dc":0.01}}}},
      {{"name":"RL","model":"resistor","nodes":["out","0"],"params":{{"r":"10k"}}}},
      {{"name":"U1","model":"opamp","nodes":["in","0","out","vcc","vee"]}}"#
  ));
  near(result.nodes["out"], 14.9, 0.1);
}

#[test]
fn opamp_follower_slews() {
  let result = tran(
    &format!(
      r#"{SUPPLIES},
        {{"name":"V1","model":"vsource","nodes":["in","0"],"params":{{"wave":2,"dc":0,"level":5,"rise":"1n","fall":"1n","width":1,"period":0,"delay":"1u"}}}},
        {{"name":"RL","model":"resistor","nodes":["out","0"],"params":{{"r":"10k"}}}},
        {{"name":"U1","model":"opamp","nodes":["in","out","out","vcc","vee"]}}"#
    ),
    30e-6,
    50e-9,
    false,
  );
  let out = &result.nodes["out"];
  let low = crossings(&result.times, out, 1.0, true)[0];
  let high = crossings(&result.times, out, 4.0, true)[0];
  near(3.0 / (high - low), 0.5e6, 0.05e6);
  near(*out.last().unwrap(), 5.0, 0.01);
}

#[test]
fn comparator_push_pull_swings_rail_to_rail() {
  let base = format!(
    r#"{SUPPLIES},
      {{"name":"RL","model":"resistor","nodes":["out","0"],"params":{{"r":"10k"}}}}"#
  );
  let high = op(&format!(
    r#"{base},
      {{"name":"V1","model":"vsource","nodes":["in","0"],"params":{{"dc":0.1}}}},
      {{"name":"U1","model":"comparator","nodes":["in","0","out","vcc","vee"]}}"#
  ));
  let low = op(&format!(
    r#"{base},
      {{"name":"V1","model":"vsource","nodes":["in","0"],"params":{{"dc":-0.1}}}},
      {{"name":"U1","model":"comparator","nodes":["in","0","out","vcc","vee"]}}"#
  ));
  near(high.nodes["out"], 14.9, 0.1);
  near(low.nodes["out"], -14.9, 0.1);
}

#[test]
fn comparator_open_collector_needs_pullup() {
  let base = r#"{"name":"VP","model":"vsource","nodes":["vcc","0"],"params":{"dc":5}},
    {"name":"RP","model":"resistor","nodes":["vcc","out"],"params":{"r":"10k"}}"#;
  let released = op(&format!(
    r#"{base},
      {{"name":"V1","model":"vsource","nodes":["in","0"],"params":{{"dc":0.1}}}},
      {{"name":"U1","model":"comparator","nodes":["in","0","out","vcc","0"],"params":{{"type":1}}}}"#
  ));
  let pulled = op(&format!(
    r#"{base},
      {{"name":"V1","model":"vsource","nodes":["in","0"],"params":{{"dc":-0.1}}}},
      {{"name":"U1","model":"comparator","nodes":["in","0","out","vcc","0"],"params":{{"type":1}}}}"#
  ));
  near(released.nodes["out"], 5.0, 0.01);
  near(pulled.nodes["out"], 0.0, 0.02);
}

#[test]
fn voltage_reference_holds_vref() {
  let result = op(
    r#"{"name":"V1","model":"vsource","nodes":["in","0"],"params":{"dc":12}},
      {"name":"R1","model":"resistor","nodes":["in","c"],"params":{"r":"1k"}},
      {"name":"U1","model":"voltage_reference","nodes":["0","c"]}"#,
  );
  near(result.nodes["c"], 2.5 + 9.5e-3 * 0.3, 0.005);
}

#[test]
fn regulator_holds_output_and_drops_out() {
  let run = |vin: f64| {
    op(&format!(
      r#"{{"name":"V1","model":"vsource","nodes":["in","0"],"params":{{"dc":{vin}}}}},
        {{"name":"RL","model":"resistor","nodes":["out","0"],"params":{{"r":"100"}}}},
        {{"name":"U1","model":"linear_regulator","nodes":["in","out","0"]}}"#
    ))
  };
  near(run(12.0).nodes["out"], 5.0, 0.01);
  near(run(6.0).nodes["out"], 4.0, 0.02);
}

#[test]
fn regulator_as_adjustable_sets_output_with_divider() {
  let result = op(
    r#"{"name":"V1","model":"vsource","nodes":["in","0"],"params":{"dc":12}},
      {"name":"R1","model":"resistor","nodes":["out","adj"],"params":{"r":"240"}},
      {"name":"R2","model":"resistor","nodes":["adj","0"],"params":{"r":"720"}},
      {"name":"U1","model":"linear_regulator","nodes":["in","out","adj"],"params":{"vout":1.25,"iq":"50u"}}"#,
  );
  near(result.nodes["out"], 1.25 * 4.0 + 50e-6 * 720.0, 0.02);
}

#[test]
fn timer555_astable_frequency() {
  let result = tran(
    r#"{"name":"V1","model":"vsource","nodes":["vcc","0"],"params":{"dc":9}},
      {"name":"R1","model":"resistor","nodes":["vcc","dis"],"params":{"r":"1k"}},
      {"name":"R2","model":"resistor","nodes":["dis","thr"],"params":{"r":"10k"}},
      {"name":"C1","model":"capacitor","nodes":["thr","0"],"params":{"c":"10n"}},
      {"name":"RL","model":"resistor","nodes":["out","0"],"params":{"r":"1k"}},
      {"name":"U1","model":"timer555","nodes":["0","thr","out","vcc","ctrl","thr","dis","vcc"]}"#,
    2e-3,
    1e-6,
    true,
  );
  let edges = crossings(&result.times, &result.nodes["out"], 4.5, true);
  let late: Vec<f64> = edges.into_iter().filter(|&time| time > 0.5e-3).collect();
  assert!(late.len() >= 5, "edges {late:?}");
  let periods: Vec<f64> = late.windows(2).map(|pair| pair[1] - pair[0]).collect();
  let period = periods.iter().sum::<f64>() / periods.len() as f64;
  assert!(periods.iter().all(|value| (value - period).abs() < 0.02 * period), "periods {periods:?}");
  let ideal = 0.693 * 21e3 * 10e-9;
  near(period, ideal, 0.03 * ideal);
}

#[test]
fn timer555_slow_blinker_stays_cheap() {
  let result = tran(
    r#"{"name":"V1","model":"vsource","nodes":["vcc","0"],"params":{"dc":9}},
      {"name":"R1","model":"resistor","nodes":["vcc","dis"],"params":{"r":"10k"}},
      {"name":"R2","model":"resistor","nodes":["dis","thr"],"params":{"r":"68k"}},
      {"name":"C1","model":"capacitor","nodes":["thr","0"],"params":{"c":"10u"}},
      {"name":"R3","model":"resistor","nodes":["out","a"],"params":{"r":"330"}},
      {"name":"D1","model":"led","nodes":["a","0"]},
      {"name":"C2","model":"capacitor","nodes":["ctrl","0"],"params":{"c":"10n"}},
      {"name":"U1","model":"timer555","nodes":["0","thr","out","vcc","ctrl","thr","dis","vcc"]}"#,
    4.0,
    0.0,
    true,
  );
  let edges = crossings(&result.times, &result.nodes["out"], 4.5, true);
  assert!(edges.len() >= 3, "edges {edges:?}");
  let period = edges[edges.len() - 1] - edges[edges.len() - 2];
  let ideal = 0.693 * 146e3 * 10e-6;
  near(period, ideal, 0.03 * ideal);
  assert!(result.times.len() < 20_000, "steps {}", result.times.len());
}

#[test]
fn regulator_settles_at_every_input_and_load() {
  for vin in [3.0, 5.0, 7.0, 9.0, 12.0, 24.0] {
    for load in [1e5, 1e3, 100.0, 10.0] {
      let parts = format!(
        r#"{{"name":"V1","model":"vsource","nodes":["in","0"],"params":{{"dc":{vin}}}}},
          {{"name":"RL","model":"resistor","nodes":["out","0"],"params":{{"r":{load}}}}},
          {{"name":"U1","model":"linear_regulator","nodes":["in","out","0"],"params":{{"ilim":1.5,"rout":"8m"}}}}"#
      );
      let wanted = 5.0_f64.min(vin - 2.0);
      near(op(&parts).nodes["out"], wanted, 0.03);
      let powered = tran(&parts, 1e-3, 1e-5, true);
      near(*powered.nodes["out"].last().unwrap(), wanted, 0.03);
    }
  }
}

#[test]
fn a_source_that_charges_a_capacitor_at_once_does_not_ring() {
  let source = r#"{"name":"V1","model":"vsource","nodes":["in","0"],"params":{"dc":5}}"#;
  let direct = tran(
    &format!(r#"{source},{{"name":"C1","model":"capacitor","nodes":["in","0"],"params":{{"c":"10u"}}}}"#),
    1e-3,
    1e-6,
    true,
  );
  near(*direct.branches["I(V1)"].last().unwrap(), 0.0, 1e-6);
  let rectified = tran(
    &format!(
      r#"{source},
      {{"name":"D1","model":"diode","nodes":["in","out"],"params":{{"is":"50u","n":1.4,"cjo":"300p"}}}},
      {{"name":"C1","model":"capacitor","nodes":["out","0"],"params":{{"c":"100u"}}}},
      {{"name":"R1","model":"resistor","nodes":["out","0"],"params":{{"r":"1k"}}}}"#
    ),
    5e-3,
    1e-5,
    true,
  );
  let peak = rectified.nodes["out"].iter().cloned().fold(0.0, f64::max);
  assert!(peak <= 5.0, "out rises to {peak} V from a 5 V source");
  near(*rectified.nodes["out"].last().unwrap(), 4.83, 0.05);
}

#[test]
fn a_source_that_jumps_with_a_voltage_is_solved_to_its_end() {
  for (formula, want) in [
    ("(V(a) > 2) ? 5 : 1", 5.0),
    ("(V(a) < 2) ? 5 : 1", 1.0),
    ("floor(V(a) + 0.5)", 3.0),
  ] {
    let source = format!("`include \"disciplines.vams\"\nmodule jump(p, a);\n inout p, a;\n electrical p, a;\n analog begin\n V(p) <+ {formula};\n end\nendmodule");
    let netlist: Netlist = serde_json::from_value(serde_json::json!({
      "models": [source],
      "instances": [
        { "name": "V1", "model": "vsource", "nodes": ["a", "0"], "params": { "wave": 0, "dc": 3 } },
        { "name": "B1", "model": "jump", "nodes": ["o", "a"], "params": {} },
        { "name": "R1", "model": "resistor", "nodes": ["o", "0"], "params": { "r": 1000 } }
      ]
    }))
    .unwrap();
    let result = solve_op(Circuit::build(&netlist, &library(), 300.15).unwrap(), &OpOptions::default()).unwrap();
    near(result.nodes["o"], want, 1e-6);
  }
}
