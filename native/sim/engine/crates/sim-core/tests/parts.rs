use std::fs;
use std::path::PathBuf;

use sim_core::op::{OpOptions, solve_op};
use sim_core::tran::{Transient, solve_tran};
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

fn peak_after(result: &TranResult, node: &str, from: f64) -> f64 {
  result
    .times
    .iter()
    .zip(&result.nodes[node])
    .filter(|(time, _)| **time >= from)
    .map(|(_, value)| value.abs())
    .fold(0.0, f64::max)
}

const SENSE: &str = r#"{"name":"V1","model":"vsource","nodes":["in","0"],"params":{"dc":1}},
  {"name":"R1","model":"resistor","nodes":["in","cp"],"params":{"r":"1k"}},
  {"name":"RL","model":"resistor","nodes":["out","0"],"params":{"r":"1k"}}"#;

#[test]
fn voltage_controlled_sources() {
  let result = op(&format!(
    r#"{SENSE},{{"name":"E1","model":"vcvs","nodes":["out","0","cp","0"],"params":{{"gain":5}}}},
      {{"name":"R2","model":"resistor","nodes":["cp","0"],"params":{{"r":"1k"}}}}"#
  ));
  near(result.nodes["out"], 2.5, 1e-6);
  let result = op(&format!(
    r#"{SENSE},{{"name":"G1","model":"vccs","nodes":["out","0","cp","0"],"params":{{"gm":"2m"}}}},
      {{"name":"R2","model":"resistor","nodes":["cp","0"],"params":{{"r":"1k"}}}}"#
  ));
  near(result.nodes["out"], 1.0, 1e-6);
}

#[test]
fn current_controlled_sources() {
  let result = op(&format!(
    r#"{SENSE},{{"name":"F1","model":"cccs","nodes":["out","0","cp","0"],"params":{{"gain":3}}}}"#
  ));
  near(result.nodes["cp"], 0.0, 1e-6);
  near(result.nodes["out"], 3.0, 1e-6);
  let result = op(&format!(
    r#"{SENSE},{{"name":"H1","model":"ccvs","nodes":["out","0","cp","0"],"params":{{"rm":"2k"}}}}"#
  ));
  near(result.nodes["out"], 2.0, 1e-6);
}

#[test]
fn transformer_steps_up_by_turns_ratio() {
  let result = tran(
    r#"{"name":"V1","model":"vsource","nodes":["in","0"],"params":{"wave":1,"dc":0,"ampl":1,"freq":"1k"}},
      {"name":"R1","model":"resistor","nodes":["in","a"],"params":{"r":"0.1"}},
      {"name":"K1","model":"coupled_inductors","nodes":["a","0","s","0"],"params":{"l1":"10m","l2":"40m","k":0.999}},
      {"name":"RL","model":"resistor","nodes":["s","0"],"params":{"r":"10k"}}"#,
    5e-3,
    5e-6,
    true,
  );
  let peak = peak_after(&result, "s", 3e-3);
  assert!(peak > 1.9 && peak < 2.01, "peak {peak}");
}

#[test]
fn crystal_passes_only_near_resonance() {
  let amplitude = |freq: &str| {
    let result = tran(
      &format!(
        r#"{{"name":"V1","model":"vsource","nodes":["in","0"],"params":{{"wave":1,"dc":0,"ampl":1,"freq":"{freq}"}}}},
          {{"name":"Y1","model":"crystal","nodes":["in","out"],"params":{{"freq":"100k","q":20,"cm":"1n","c0":0}}}},
          {{"name":"RL","model":"resistor","nodes":["out","0"],"params":{{"r":"79.58"}}}}"#
      ),
      400e-6,
      1e-7,
      true,
    );
    peak_after(&result, "out", 300e-6)
  };
  let resonant = amplitude("100k");
  assert!((resonant - 0.5).abs() < 0.02, "resonant {resonant}");
  let off = amplitude("50k");
  assert!(off < 0.05, "off {off}");
}

#[test]
fn battery_voltage_follows_charge_and_load() {
  let result = op(
    r#"{"name":"B1","model":"battery","nodes":["p","0"],"params":{"soc":100,"r":"0.1"}},
      {"name":"RL","model":"resistor","nodes":["p","0"],"params":{"r":"1"}}"#,
  );
  near(result.nodes["p"], 4.2 / 1.1, 1e-3);
  let result = op(
    r#"{"name":"B1","model":"battery","nodes":["p","0"],"params":{"chem":1,"cells":4,"soc":50}},
      {"name":"RL","model":"resistor","nodes":["p","0"],"params":{"r":"1M"}}"#,
  );
  near(result.nodes["p"], 4.0 * (1.0 + 0.2 * (1.0 - (-5.0_f64).exp()) + 0.2 * 0.125), 1e-3);
}

#[test]
fn solar_cell_open_circuit_and_short_circuit() {
  let open = op(
    r#"{"name":"PV1","model":"solar_cell","nodes":["p","0"]},
      {"name":"RL","model":"resistor","nodes":["p","0"],"params":{"r":"1M"}}"#,
  );
  near(open.nodes["p"], 0.6, 0.01);
  let short = op(
    r#"{"name":"PV1","model":"solar_cell","nodes":["p","0"]},
      {"name":"RL","model":"resistor","nodes":["p","0"],"params":{"r":"10m"}}"#,
  );
  near(short.nodes["p"] / 10e-3, 0.5, 0.01);
  let dark = op(
    r#"{"name":"PV1","model":"solar_cell","nodes":["p","0"],"params":{"sun":0}},
      {"name":"RL","model":"resistor","nodes":["p","0"],"params":{"r":"1k"}}"#,
  );
  near(dark.nodes["p"], 0.0, 1e-9);
}

fn fuse_run(volts: f64) -> TranResult {
  tran(
    &format!(
      r#"{{"name":"V1","model":"vsource","nodes":["in","0"],"params":{{"dc":{volts}}}}},
        {{"name":"F1","model":"fuse","nodes":["in","out"],"params":{{"rating":1,"i2t":"10m"}}}},
        {{"name":"RL","model":"resistor","nodes":["out","0"],"params":{{"r":"1"}}}}"#
    ),
    5e-3,
    1e-5,
    true,
  )
}

#[test]
fn fuse_blows_on_overload_and_stays_open() {
  let blown = fuse_run(5.0);
  assert!(blown.nodes["out"].last().unwrap().abs() < 1e-6);
  assert!(blown.warnings.iter().any(|warning| warning.message == "Fuse blown"));
  let first = blown.warnings.iter().find(|warning| warning.message == "Fuse blown").unwrap();
  assert!(first.time > 2e-4 && first.time < 8e-4, "blew at {}", first.time);
  let fine = fuse_run(0.5);
  near(*fine.nodes["out"].last().unwrap(), 0.5 / 1.05, 1e-3);
  assert!(fine.warnings.is_empty());
}

#[test]
fn thermistor_follows_beta_curve() {
  let current = |params: &str| {
    let result = op(&format!(
      r#"{{"name":"V1","model":"vsource","nodes":["in","0"],"params":{{"dc":0.1}}}},
        {{"name":"RT1","model":"thermistor","nodes":["in","0"],"params":{params}}}"#
    ));
    -result.branches["I(V1)"]
  };
  near(0.1 / current("{}"), 10e3, 10.0);
  near(0.1 / current(r#"{"tamb":50}"#), 10e3 * (3950.0_f64 * (1.0 / 323.15 - 1.0 / 298.15)).exp(), 10.0);
  near(0.1 / current(r#"{"type":1,"tamb":50}"#), 10e3 * (-3950.0_f64 * (1.0 / 323.15 - 1.0 / 298.15)).exp(), 30.0);
}

#[test]
fn varistor_clamps_near_its_voltage() {
  let result = op(
    r#"{"name":"I1","model":"isource","nodes":["p","0"],"params":{"dc":"1m"}},
      {"name":"RV1","model":"varistor","nodes":["p","0"]}"#,
  );
  near(result.nodes["p"], 390.0, 0.5);
  let result = op(
    r#"{"name":"V1","model":"vsource","nodes":["in","0"],"params":{"dc":100}},
      {"name":"R1","model":"resistor","nodes":["in","p"],"params":{"r":"1k"}},
      {"name":"RV1","model":"varistor","nodes":["p","0"]}"#,
  );
  near(result.nodes["p"], 100.0, 1e-3);
  let result = op(
    r#"{"name":"V1","model":"vsource","nodes":["in","0"],"params":{"dc":1000}},
      {"name":"R1","model":"resistor","nodes":["in","p"],"params":{"r":"1k"}},
      {"name":"RV1","model":"varistor","nodes":["p","0"],"params":{"pmax":100}}"#,
  );
  assert!(result.nodes["p"] > 390.0 && result.nodes["p"] < 500.0, "clamp {}", result.nodes["p"]);
}

#[test]
fn resettable_fuse_limits_without_latching() {
  let result = tran(
    r#"{"name":"V1","model":"vsource","nodes":["in","0"],"params":{"dc":5}},
      {"name":"F1","model":"fuse","nodes":["in","out"],"params":{"rating":1,"i2t":"10m","reset":1}},
      {"name":"RL","model":"resistor","nodes":["out","0"],"params":{"r":"1"}}"#,
    20e-3,
    1e-5,
    true,
  );
  let late: Vec<f64> = result
    .times
    .iter()
    .zip(&result.nodes["out"])
    .filter(|(time, _)| **time > 10e-3)
    .map(|(_, value)| *value)
    .collect();
  let mean = late.iter().sum::<f64>() / late.len() as f64;
  assert!(mean > 0.1 && mean < 2.0, "mean {mean}");
}

#[test]
fn lifepo4_and_nicd_chemistries() {
  let volts = |params: &str| {
    op(&format!(
      r#"{{"name":"B1","model":"battery","nodes":["p","0"],"params":{params}}},
        {{"name":"RL","model":"resistor","nodes":["p","0"],"params":{{"r":"1Meg"}}}}"#
    ))
    .nodes["p"]
  };
  let flat = volts(r#"{"chem":4,"soc":50}"#);
  near(flat, 2.5 + 0.7 * (1.0 - (-5.0_f64).exp()) + 0.45 * 0.5_f64.powi(20), 1e-4);
  assert!((volts(r#"{"chem":4,"soc":80}"#) - volts(r#"{"chem":4,"soc":30}"#)).abs() < 0.1);
  near(volts(r#"{"chem":4,"soc":100,"cells":4}"#), 4.0 * 3.65, 0.01);
  near(volts(r#"{"chem":5,"soc":100}"#), 1.35, 1e-3);
}

fn thermal_fuse_run(fuse: &str, volts: f64) -> TranResult {
  tran(
    &format!(
      r#"{{"name":"V1","model":"vsource","nodes":["in","0"],"params":{{"dc":{volts}}}}},
        {{"name":"TF1","model":"thermal_fuse","nodes":["in","out"],"params":{fuse}}},
        {{"name":"RL","model":"resistor","nodes":["out","0"],"params":{{"r":"1","watt":100}}}}"#
    ),
    20e-3,
    1e-5,
    true,
  )
}

#[test]
fn thermal_fuse_opens_above_cutoff_and_latches() {
  let cool = thermal_fuse_run(r#"{"topen":102}"#, 5.0);
  near(*cool.nodes["out"].last().unwrap(), 5.0 / 1.005, 1e-3);
  assert!(cool.warnings.is_empty());
  let hot = thermal_fuse_run(r#"{"topen":102,"tamb":110}"#, 5.0);
  assert!(hot.nodes["out"].last().unwrap().abs() < 1e-6);
  assert!(hot.warnings.iter().any(|warning| warning.message == "Thermal fuse open"));
  let heated = thermal_fuse_run(r#"{"topen":102,"r":0.5,"rth":100,"tau":"1m","rating":100}"#, 5.0);
  let open = heated.warnings.iter().find(|warning| warning.message == "Thermal fuse open").expect("self heating trips");
  assert!(open.time > 1e-5 && open.time < 5e-3, "opened at {}", open.time);
  assert!(heated.nodes["out"].last().unwrap().abs() < 1e-6);
}

#[test]
fn potentiometer_divides_by_position_and_taper() {
  let divider = |params: &str| {
    op(&format!(
      r#"{{"name":"V1","model":"vsource","nodes":["a","0"],"params":{{"dc":10}}}},
      {{"name":"RV1","model":"potentiometer","nodes":["a","w","0"],"params":{params}}}"#
    ))
    .nodes["w"]
  };
  near(divider(r#"{"pos":30}"#), 10.0 * 7001.0 / 10002.0, 1e-6);
  near(divider(r#"{"pos":50,"taper":1}"#), 10.0 * (10000.0 * (1.0 - 9.0 / 99.0) + 1.0) / 10002.0, 1e-6);
}

#[test]
fn variable_resistor_follows_position() {
  let result = op(r#"{"name":"V1","model":"vsource","nodes":["a","0"],"params":{"dc":1}},
    {"name":"RV1","model":"variable_resistor","nodes":["a","0"],"params":{"pos":25}}"#);
  near(-result.branches["I(V1)"], 1.0 / 2501.0, 1e-9);
}

fn switched(part: &str) -> f64 {
  op(&format!(
    r#"{{"name":"V1","model":"vsource","nodes":["in","0"],"params":{{"dc":5}}}},
    {part},
    {{"name":"RL","model":"resistor","nodes":["out","0"],"params":{{"r":"1k"}}}}"#
  ))
  .nodes["out"]
}

#[test]
fn switches_and_buttons_open_and_close() {
  let spst = |on: u8| switched(&format!(r#"{{"name":"S1","model":"switch_spst","nodes":["in","out"],"params":{{"on":{on}}}}}"#));
  near(spst(0), 0.0, 1e-5);
  near(spst(1), 5.0, 1e-3);
  let spdt = |to: u8| switched(&format!(r#"{{"name":"S1","model":"switch_spdt","nodes":["in","out","x"],"params":{{"to":{to}}}}}"#));
  near(spdt(0), 5.0, 1e-3);
  near(spdt(1), 0.0, 1e-5);
  let button = |pressed: u8, contact: u8| {
    switched(&format!(
      r#"{{"name":"SW1","model":"button","nodes":["in","out"],"params":{{"pressed":{pressed},"contact":{contact},"rating":1}}}}"#
    ))
  };
  near(button(0, 0), 0.0, 1e-5);
  near(button(1, 0), 5.0, 1e-3);
  near(button(0, 1), 5.0, 1e-3);
  near(button(1, 1), 0.0, 1e-5);
}

#[test]
fn buzzer_sounds_above_min_voltage() {
  let sound = |volts: f64| {
    op(&format!(
      r#"{{"name":"V1","model":"vsource","nodes":["p","0"],"params":{{"dc":{volts}}}}},
      {{"name":"BZ1","model":"buzzer","nodes":["p","0"]}}"#
    ))
    .outputs["BZ1"]["sound"]
  };
  near(sound(2.0), 0.0, 1e-9);
  near(sound(4.0), 0.5, 1e-9);
  near(sound(5.0), 1.0, 1e-9);
}

#[test]
fn relay_pulls_in_holds_and_drops_out_live() {
  let circuit = circuit(
    r#"{"name":"VC","model":"vsource","nodes":["coil","0"],"params":{"dc":5}},
    {"name":"K1","model":"relay","nodes":["coil","0","in","out","rest"]},
    {"name":"V1","model":"vsource","nodes":["in","0"],"params":{"dc":12}},
    {"name":"RL","model":"resistor","nodes":["out","0"],"params":{"r":"1k","watt":1}},
    {"name":"RN","model":"resistor","nodes":["rest","0"],"params":{"r":"1k","watt":1}}"#,
  );
  let options = TranOptions { tstop: 0.1, tstep: 1e-4, uic: true, ..TranOptions::default() };
  let mut run = Transient::new(circuit, &options).unwrap();
  let out = run.circuit().names.iter().position(|name| name == "out").unwrap();
  let rest = run.circuit().names.iter().position(|name| name == "rest").unwrap();
  let advance = |run: &mut Transient, until: f64| {
    while run.time() < until {
      run.step().unwrap();
    }
  };
  advance(&mut run, 0.03);
  near(run.solution()[out], 12.0, 0.01);
  near(run.solution()[rest], 0.0, 1e-3);
  run.set_param("VC", "dc", 2.0).unwrap();
  advance(&mut run, 0.06);
  near(run.solution()[out], 12.0, 0.01);
  run.set_param("VC", "dc", 0.2).unwrap();
  advance(&mut run, 0.09);
  near(run.solution()[out], 0.0, 1e-3);
  near(run.solution()[rest], 12.0, 0.01);
  assert!(run.set_param("K1", "nope", 1.0).is_err());
}

#[test]
fn live_switch_toggle_changes_output() {
  let circuit = circuit(
    r#"{"name":"V1","model":"vsource","nodes":["in","0"],"params":{"dc":5}},
    {"name":"S1","model":"switch_spst","nodes":["in","out"]},
    {"name":"RL","model":"resistor","nodes":["out","0"],"params":{"r":"1k"}},
    {"name":"C1","model":"capacitor","nodes":["out","0"],"params":{"c":"1u"}}"#,
  );
  let options = TranOptions { tstop: 0.02, tstep: 1e-4, ..TranOptions::default() };
  let mut run = Transient::new(circuit, &options).unwrap();
  let out = run.circuit().names.iter().position(|name| name == "out").unwrap();
  while run.time() < 0.005 {
    run.step().unwrap();
  }
  near(run.solution()[out], 0.0, 1e-5);
  run.set_param("S1", "on", 1.0).unwrap();
  while !run.done() {
    run.step().unwrap();
  }
  near(run.solution()[out], 5.0, 1e-3);
  assert!(run.set_param("S1", "on", 2.0).is_err());
}

#[test]
fn timestep_too_small_warns_and_keeps_running() {
  let mut library = library();
  library
    .add_source(
      r#"`include "disciplines.vams"
module dead_end(p, n);
  inout p, n;
  electrical p, n;
  analog I(p, n) <+ V(p, n) > 1 ? ln(1 - V(p, n)) : -1m;
endmodule"#,
    )
    .unwrap();
  let netlist: Netlist = serde_json::from_str(
    r#"{"instances":[
      {"name":"C1","model":"capacitor","nodes":["a","0"],"params":{"c":1e-6}},
      {"name":"X1","model":"dead_end","nodes":["a","0"],"params":{}}
    ]}"#,
  )
  .unwrap();
  let circuit = Circuit::build(&netlist, &library, 300.15).unwrap();
  let mut run = Transient::new(
    circuit,
    &TranOptions {
      tstop: 1e9,
      uic: true,
      ..TranOptions::default()
    },
  )
  .unwrap();
  while run.time() < 3e-3 {
    run.step().unwrap();
  }
  assert!(run.warnings().iter().any(|warning| warning.message == "Timestep too small"));
}

#[test]
fn power_rail_holds_its_voltage() {
  let result = op(
    r#"{"name":"PWR1","model":"power","nodes":["vcc"],"params":{"v":3.3}},
    {"name":"R1","model":"resistor","nodes":["vcc","0"],"params":{"r":1000}}"#,
  );
  near(result.nodes["vcc"], 3.3, 1e-9);
}

#[test]
fn bridge_rectifier_gives_two_drops_below_input_either_way() {
  let out = |volts: f64| {
    let result = op(&format!(
      r#"{{"name":"V1","model":"vsource","nodes":["ac1","ac2"],"params":{{"dc":{volts}}}}},
        {{"name":"BR1","model":"bridge_rectifier","nodes":["ac1","ac2","pos","0"],"params":{{}}}},
        {{"name":"RL","model":"resistor","nodes":["pos","0"],"params":{{"r":"1k"}}}}"#
    ));
    result.nodes["pos"]
  };
  let forward = out(10.0);
  assert!(forward > 8.2 && forward < 9.0, "{forward}");
  near(out(-10.0), forward, 1e-3);
}

fn pair_collector(model: &str) -> (f64, f64) {
  let result = op(&format!(
    r#"{{"name":"V1","model":"vsource","nodes":["vcc","0"],"params":{{"dc":10}}}},
      {{"name":"RC","model":"resistor","nodes":["vcc","c"],"params":{{"r":"10"}}}},
      {{"name":"RB","model":"resistor","nodes":["vcc","b"],"params":{{"r":"1Meg"}}}},
      {{"name":"Q1","model":"{model}","nodes":["c","b","0"],"params":{{"bf":100,"r1":0,"r2":0}}}}"#
  ));
  let base = (10.0 - result.nodes["b"]) / 1e6;
  ((10.0 - result.nodes["c"]) / 10.0 / base, result.nodes["b"])
}

#[test]
fn darlington_and_sziklai_multiply_beta() {
  let (gain, vbe) = pair_collector("darlington");
  assert!(gain > 8000.0 && gain < 10500.0, "{gain}");
  assert!(vbe > 1.1 && vbe < 1.6, "{vbe}");
  let result = op(
    r#"{"name":"V1","model":"vsource","nodes":["vcc","0"],"params":{"dc":10}},
      {"name":"RC","model":"resistor","nodes":["vcc","c"],"params":{"r":"10"}},
      {"name":"RB","model":"resistor","nodes":["vcc","b"],"params":{"r":"1Meg"}},
      {"name":"Q1","model":"sziklai","nodes":["c","b","0"],"params":{"bf":100}}"#,
  );
  let gain = (10.0 - result.nodes["c"]) / 10.0 / ((10.0 - result.nodes["b"]) / 1e6);
  assert!(gain > 8000.0 && gain < 10500.0, "{gain}");
  assert!(result.nodes["b"] < 0.8, "{}", result.nodes["b"]);
}

#[test]
fn digital_transistor_switches_from_logic_input() {
  let collector = |input: f64| {
    op(&format!(
      r#"{{"name":"V1","model":"vsource","nodes":["vcc","0"],"params":{{"dc":5}}}},
        {{"name":"VIN","model":"vsource","nodes":["in","0"],"params":{{"dc":{input}}}}},
        {{"name":"RC","model":"resistor","nodes":["vcc","c"],"params":{{"r":"1k"}}}},
        {{"name":"Q1","model":"digital_transistor","nodes":["c","in","0"],"params":{{}}}}"#
    ))
    .nodes["c"]
  };
  assert!(collector(5.0) < 0.3);
  assert!(collector(0.5) > 4.9);
}

#[test]
fn rgb_led_glows_per_channel() {
  let result = op(
    r#"{"name":"V1","model":"vsource","nodes":["vcc","0"],"params":{"dc":5}},
      {"name":"RR","model":"resistor","nodes":["vcc","r"],"params":{"r":"150"}},
      {"name":"RB","model":"resistor","nodes":["vcc","b"],"params":{"r":"100"}},
      {"name":"D1","model":"rgb_led","nodes":["r","0","b","0"],"params":{}}"#,
  );
  let glow = &result.outputs["D1"];
  assert!(glow["dr.glow"] > 0.8, "{glow:?}");
  assert!(glow["dg.glow"] < 0.01, "{glow:?}");
  assert!(glow["db.glow"] > 0.8, "{glow:?}");
}

#[test]
fn coin_cell_chemistry() {
  let result = op(
    r#"{"name":"B1","model":"battery","nodes":["p","0"],"params":{"chem":6,"soc":100}},
      {"name":"RL","model":"resistor","nodes":["p","0"],"params":{"r":"1Meg"}}"#,
  );
  near(result.nodes["p"], 3.2, 1e-3);
}

fn value_at(result: &TranResult, node: &str, time: f64) -> f64 {
  let index = result.times.iter().position(|t| *t >= time).unwrap_or(result.times.len() - 1);
  result.nodes[node][index]
}

fn crossings(result: &TranResult, node: &str, from: f64, level: f64) -> usize {
  let values: Vec<f64> = result.times.iter().zip(&result.nodes[node]).filter(|(t, _)| **t >= from).map(|(_, v)| *v).collect();
  values.windows(2).filter(|pair| pair[0] < level && pair[1] >= level).count()
}

#[test]
fn scr_latches_on_gate_and_drops_out_below_holding() {
  let result = tran(
    r#"{"name":"VS","model":"vsource","nodes":["vs","0"],"params":{"wave":3,"points":"0 12, 6m 12, 6.1m 0, 8m 0, 8.1m 12"}},
      {"name":"VG","model":"vsource","nodes":["vg","0"],"params":{"wave":3,"points":"0 0, 2m 0, 2.01m 5, 3m 5, 3.01m 0"}},
      {"name":"RL","model":"resistor","nodes":["vs","a"],"params":{"r":"100","watt":5}},
      {"name":"RG","model":"resistor","nodes":["vg","g"],"params":{"r":"470"}},
      {"name":"X1","model":"thyristor","nodes":["a","0","g"],"params":{}}"#,
    10e-3,
    10e-6,
    true,
  );
  assert!(value_at(&result, "a", 1.5e-3) > 11.5);
  assert!(value_at(&result, "a", 2.5e-3) < 1.5);
  assert!(value_at(&result, "a", 5e-3) < 1.5);
  assert!(value_at(&result, "a", 9.5e-3) > 11.5);
}

#[test]
fn triac_conducts_both_halves_after_gate_fires() {
  let result = tran(
    r#"{"name":"VS","model":"vsource","nodes":["vs","0"],"params":{"wave":1,"dc":0,"ampl":24,"freq":"50"}},
      {"name":"VG","model":"vsource","nodes":["vg","0"],"params":{"wave":2,"dc":0,"level":5,"width":"200u","period":"10m","delay":"2m"}},
      {"name":"RL","model":"resistor","nodes":["vs","a"],"params":{"r":"100","watt":10}},
      {"name":"RG","model":"resistor","nodes":["vg","g"],"params":{"r":"220"}},
      {"name":"X1","model":"triac","nodes":["a","0","g"],"params":{}}"#,
    40e-3,
    20e-6,
    true,
  );
  assert!(value_at(&result, "a", 5e-3).abs() < 2.0, "{}", value_at(&result, "a", 5e-3));
  assert!(value_at(&result, "a", 15e-3).abs() < 2.0, "{}", value_at(&result, "a", 15e-3));
  assert!(value_at(&result, "a", 1e-3) > 6.0);
}

#[test]
fn diac_relaxation_oscillates() {
  let result = tran(
    r#"{"name":"VS","model":"vsource","nodes":["vs","0"],"params":{"dc":60}},
      {"name":"R1","model":"resistor","nodes":["vs","c"],"params":{"r":"100k"}},
      {"name":"C1","model":"capacitor","nodes":["c","0"],"params":{"c":"100n"}},
      {"name":"D1","model":"diac","nodes":["c","o"],"params":{}},
      {"name":"RL","model":"resistor","nodes":["o","0"],"params":{"r":"100"}}"#,
    40e-3,
    20e-6,
    true,
  );
  let peak = peak_after(&result, "c", 0.0);
  assert!(peak > 30.0 && peak < 34.0, "{peak}");
  assert!(crossings(&result, "o", 0.0, 1.0) >= 3);
}

#[test]
fn igbt_switches_load_from_gate_voltage() {
  let collector = |gate: f64| {
    op(&format!(
      r#"{{"name":"VS","model":"vsource","nodes":["vs","0"],"params":{{"dc":100}}}},
        {{"name":"VG","model":"vsource","nodes":["g","0"],"params":{{"dc":{gate}}}}},
        {{"name":"RL","model":"resistor","nodes":["vs","c"],"params":{{"r":"10","watt":2000}}}},
        {{"name":"Q1","model":"igbt","nodes":["c","g","0"],"params":{{}}}}"#
    ))
    .nodes["c"]
  };
  assert!(collector(0.0) > 99.0);
  let on = collector(15.0);
  assert!(on > 0.5 && on < 3.0, "{on}");
}

#[test]
fn ujt_relaxation_oscillator_runs() {
  let result = tran(
    r#"{"name":"VS","model":"vsource","nodes":["vs","0"],"params":{"dc":12}},
      {"name":"RT","model":"resistor","nodes":["vs","e"],"params":{"r":"47k"}},
      {"name":"CT","model":"capacitor","nodes":["e","0"],"params":{"c":"100n"}},
      {"name":"R2","model":"resistor","nodes":["vs","b2"],"params":{"r":"470"}},
      {"name":"R1","model":"resistor","nodes":["b1","0"],"params":{"r":"47"}},
      {"name":"Q1","model":"ujt","nodes":["e","b1","b2"],"params":{}}"#,
    30e-3,
    10e-6,
    true,
  );
  let peak = peak_after(&result, "e", 0.0);
  assert!(peak > 7.0 && peak < 10.0, "{peak}");
  assert!(crossings(&result, "b1", 0.0, 0.5) >= 3);
}

#[test]
fn tunnel_diode_has_negative_resistance() {
  let current = |volts: f64| {
    let result = op(&format!(
      r#"{{"name":"V1","model":"vsource","nodes":["a","0"],"params":{{"dc":{volts}}}}},
        {{"name":"D1","model":"tunnel_diode","nodes":["a","0"],"params":{{}}}}"#
    ));
    -result.branches["I(V1)"]
  };
  let peak = current(0.065);
  let valley = current(0.3);
  assert!(peak > 4e-3 && peak < 5.5e-3, "{peak}");
  assert!(valley < 0.3 * peak, "{valley}");
  assert!(current(0.55) > peak);
}

#[test]
fn inamp_gain_follows_resistor() {
  let result = op(
    r#"{"name":"VP","model":"vsource","nodes":["vp","0"],"params":{"dc":15}},
      {"name":"VN","model":"vsource","nodes":["vn","0"],"params":{"dc":-15}},
      {"name":"VA","model":"vsource","nodes":["a","0"],"params":{"dc":2.1}},
      {"name":"VB","model":"vsource","nodes":["b","0"],"params":{"dc":2.0}},
      {"name":"VR","model":"vsource","nodes":["ref","0"],"params":{"dc":1}},
      {"name":"RL","model":"resistor","nodes":["out","0"],"params":{"r":"10k"}},
      {"name":"U1","model":"inamp","nodes":["a","b","out","ref","vp","vn"],"params":{"rg":"5.2k"}}"#,
  );
  near(result.nodes["out"], 1.0 + 0.1 * (1.0 + 49.4 / 5.2), 0.02);
}

#[test]
fn sample_hold_keeps_value_when_control_low() {
  let result = tran(
    r#"{"name":"VI","model":"vsource","nodes":["in","0"],"params":{"wave":1,"dc":0,"ampl":2,"freq":"100"}},
      {"name":"VC","model":"vsource","nodes":["ctrl","0"],"params":{"wave":3,"points":"0 5, 2.5m 5, 2.51m 0"}},
      {"name":"RL","model":"resistor","nodes":["out","0"],"params":{"r":"10k"}},
      {"name":"U1","model":"sample_hold","nodes":["in","ctrl","out","0"],"params":{}}"#,
    8e-3,
    10e-6,
    true,
  );
  let held = value_at(&result, "out", 3e-3);
  near(held, 2.0, 0.05);
  near(value_at(&result, "out", 7.5e-3), held, 0.01);
}

#[test]
fn vco_frequency_tracks_input() {
  let cycles = |volts: f64| {
    let result = tran(
      &format!(
        r#"{{"name":"VI","model":"vsource","nodes":["in","0"],"params":{{"dc":{volts}}}}},
          {{"name":"RL","model":"resistor","nodes":["out","0"],"params":{{"r":"10k"}}}},
          {{"name":"U1","model":"vco","nodes":["in","out","0"],"params":{{}}}}"#
      ),
      20e-3,
      5e-6,
      true,
    );
    crossings(&result, "out", 0.0, 2.5)
  };
  let slow = cycles(0.0);
  let fast = cycles(2.0);
  assert!((19..=21).contains(&slow), "{slow}");
  assert!((58..=61).contains(&fast), "{fast}");
}

