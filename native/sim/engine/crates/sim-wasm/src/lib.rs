use std::cell::{OnceCell, RefCell};
use std::ops::Range;

use serde::Serialize;
use serde_json::{Value, json};
use sim_core::netlist::Netlist;
use sim_core::op::solve_op;
use sim_core::tran::{Transient, solve_tran};
use sim_core::{Circuit, Library, OpOptions, TranOptions};
use wasm_bindgen::prelude::*;

mod embedded {
  include!(concat!(env!("OUT_DIR"), "/library.rs"));
}

thread_local! {
  static LIBRARY: OnceCell<Library> = const { OnceCell::new() };
  static SESSION: RefCell<Option<Session>> = const { RefCell::new(None) };
}

struct Session {
  run: Transient,
  traced: Vec<Range<usize>>,
  native: Vec<Range<usize>>,
}

impl Session {
  fn new(run: Transient) -> Session {
    let mut traced = Vec::new();
    let mut native = Vec::new();
    let mut offset = 0;
    for device in &run.circuit().devices {
      let width = device.model.ports.len() + device.model.outputs.len();
      traced.push(offset..offset + width);
      offset += width;
      native.push(offset..offset + device.native_outputs);
      offset += device.native_outputs;
    }
    Session { run, traced, native }
  }

  fn push_row(&self, rows: &mut Vec<f64>) {
    let terminals = self.run.terminals();
    rows.push(self.run.time());
    rows.extend_from_slice(self.run.solution());
    for range in &self.traced {
      rows.extend_from_slice(&terminals[range.clone()]);
    }
  }

  fn native_values(&self) -> Vec<f64> {
    let terminals = self.run.terminals();
    self.native.iter().flat_map(|range| terminals[range.clone()].iter().copied()).collect()
  }
}

fn with_library<T>(action: impl FnOnce(&Library) -> T) -> T {
  LIBRARY.with(|cell| {
    action(cell.get_or_init(|| {
      Library::from_sources(embedded::SOURCES.iter().map(|(_, source)| *source))
        .unwrap_or_else(|(index, errors)| panic!("{}: {errors:?}", embedded::SOURCES[index].0))
    }))
  })
}

fn success(key: &str, value: impl Serialize) -> String {
  let mut body = serde_json::Map::new();
  body.insert("ok".into(), Value::Bool(true));
  body.insert(
    key.into(),
    serde_json::to_value(value).unwrap_or(Value::Null),
  );
  Value::Object(body).to_string()
}

fn failure(key: &str, value: impl Serialize) -> String {
  json!({ "ok": false, key: value }).to_string()
}

pub fn engine_info_json() -> String {
  json!({
    "engine": env!("CARGO_PKG_VERSION"),
    "khdl": khdl::VERSION,
    "simCore": sim_core::VERSION,
    "simDigital": sim_digital::VERSION,
    "mcuAvr": mcu_avr::VERSION,
  })
  .to_string()
}

#[wasm_bindgen(js_name = engineInfo)]
pub fn engine_info() -> String {
  engine_info_json()
}

#[wasm_bindgen(js_name = libraryInfo)]
pub fn library_info() -> String {
  with_library(|library| success("models", library.infos()))
}

#[wasm_bindgen(js_name = compileModel)]
pub fn compile_model(source: &str) -> String {
  match with_library(|library| library.compile(source)) {
    Ok(models) => success(
      "models",
      models.iter().map(|model| model.info()).collect::<Vec<_>>(),
    ),
    Err(errors) => failure("errors", errors),
  }
}

fn build(netlist_json: &str) -> Result<Circuit, String> {
  let netlist: Netlist =
    serde_json::from_str(netlist_json).map_err(|error| format!("Bad netlist: {error}"))?;
  with_library(|library| Circuit::build(&netlist, library, khdl::model::DEFAULT_TEMPERATURE))
}

fn respond(outcome: Result<impl Serialize, String>) -> String {
  match outcome {
    Ok(result) => success("result", result),
    Err(error) => failure("error", error),
  }
}

#[wasm_bindgen(js_name = runOp)]
pub fn run_op(netlist_json: &str) -> String {
  respond(build(netlist_json).and_then(|circuit| solve_op(circuit, &OpOptions::default())))
}

#[wasm_bindgen(js_name = runTran)]
pub fn run_tran(netlist_json: &str, options_json: &str) -> String {
  let options = parse_options(options_json);
  respond(options.and_then(|options| solve_tran(build(netlist_json)?, &options)))
}

fn parse_options(options_json: &str) -> Result<TranOptions, String> {
  serde_json::from_str(options_json).map_err(|error| format!("Bad options: {error}"))
}

fn layout(run: &Transient) -> Value {
  let circuit = run.circuit();
  json!({
    "names": circuit.names,
    "nodeCount": circuit.node_count,
    "devices": circuit.devices.iter().map(|device| json!({
      "name": device.name,
      "ports": device.model.ports,
      "outputs": device.model.outputs.iter().map(|(name, _)| name.clone()).collect::<Vec<_>>(),
      "native": device.native_outputs,
    })).collect::<Vec<_>>(),
  })
}

#[wasm_bindgen(js_name = tranStart)]
pub fn tran_start(netlist_json: &str, options_json: &str) -> String {
  let started =
    parse_options(options_json).and_then(|options| Transient::new(build(netlist_json)?, &options));
  SESSION.with(|session| {
    let mut session = session.borrow_mut();
    *session = None;
    respond(started.map(|run| {
      let info = layout(&run);
      *session = Some(Session::new(run));
      info
    }))
  })
}

#[wasm_bindgen(js_name = tranAdvance)]
pub fn tran_advance(until: f64, max_steps: u32, include_start: bool) -> Result<Vec<f64>, String> {
  SESSION.with(|session| {
    let mut session = session.borrow_mut();
    let session = session.as_mut().ok_or("No simulation running")?;
    let mut rows = Vec::new();
    if include_start {
      session.push_row(&mut rows);
    }
    let mut steps = 0;
    while !session.run.done() && session.run.time() < until && steps < max_steps {
      session.run.step()?;
      session.push_row(&mut rows);
      steps += 1;
    }
    Ok(rows)
  })
}

#[wasm_bindgen(js_name = tranStatus)]
pub fn tran_status() -> String {
  SESSION.with(|session| {
    let mut session = session.borrow_mut();
    respond(
      session
        .as_mut()
        .ok_or("No simulation running")
        .map(|session| {
          let run = &mut session.run;
          let serial: serde_json::Map<String, Value> = run
            .take_serial()
            .into_iter()
            .map(|(name, bytes)| (name, Value::String(String::from_utf8_lossy(&bytes).into_owned())))
            .collect();
          let bauds: serde_json::Map<String, Value> = run.serial_bauds().into_iter().map(|(name, baud)| (name, json!(baud))).collect();
          json!({
            "serial": serial,
            "bauds": bauds,
            "stopped": run.stopped_chips().into_iter().collect::<std::collections::BTreeMap<_, _>>(),
            "time": run.time(),
            "done": run.done(),
            "warnings": run.warnings(),
            "accepted": run.accepted,
            "rejected": run.rejected,
            "iterations": run.iterations(),
          })
        })
        .map_err(String::from),
    )
  })
}

#[wasm_bindgen(js_name = tranSetParam)]
pub fn tran_set_param(device: &str, param: &str, value: f64) -> Result<(), String> {
  SESSION.with(|session| {
    let mut session = session.borrow_mut();
    let run = &mut session.as_mut().ok_or("No simulation running")?.run;
    run.set_param(device, param, value)
  })
}

#[wasm_bindgen(js_name = tranSerialIn)]
pub fn tran_serial_in(device: &str, text: &str) -> Result<(), String> {
  SESSION.with(|session| {
    let mut session = session.borrow_mut();
    let run = &mut session.as_mut().ok_or("No simulation running")?.run;
    run.serial_input(device, text.as_bytes())
  })
}

#[wasm_bindgen(js_name = tranNative)]
pub fn tran_native() -> Vec<f64> {
  SESSION.with(|session| session.borrow().as_ref().map(Session::native_values).unwrap_or_default())
}

#[wasm_bindgen(js_name = tranScreens)]
pub fn tran_screens() -> Vec<u32> {
  SESSION.with(|session| {
    let mut session = session.borrow_mut();
    let Some(session) = session.as_mut() else { return Vec::new() };
    let mut packed = Vec::new();
    for (device, screen) in session.run.take_screens() {
      packed.extend([device as u32, screen.width as u32, screen.height as u32]);
      packed.extend(screen.pixels);
    }
    packed
  })
}

#[wasm_bindgen(js_name = tranStop)]
pub fn tran_stop() {
  SESSION.with(|session| session.borrow_mut().take());
}

#[cfg(test)]
mod tests {
  use super::*;

  fn parse(text: String) -> Value {
    serde_json::from_str(&text).unwrap()
  }

  #[test]
  fn engine_info_lists_every_crate() {
    let info = parse(engine_info_json());
    for key in ["engine", "khdl", "simCore", "simDigital", "mcuAvr"] {
      assert!(info[key].is_string(), "missing {key}");
    }
  }

  #[test]
  fn library_has_core_models() {
    let info = parse(library_info());
    let names: Vec<&str> = info["models"]
      .as_array()
      .unwrap()
      .iter()
      .map(|model| model["name"].as_str().unwrap())
      .collect();
    for name in ["ground", "isource", "resistor", "vsource"] {
      assert!(names.contains(&name), "missing {name}");
    }
  }

  #[test]
  fn compile_reports_errors() {
    let result = parse(compile_model(
      "module m(p); inout p; electrical p; analog I(p) <+ x; endmodule",
    ));
    assert_eq!(result["ok"], false);
    assert_eq!(result["errors"][0]["message"], "Unknown name 'x'");
    assert_eq!(result["errors"][0]["column"], 52);
  }

  #[test]
  fn run_op_solves_divider() {
    let netlist = r#"{"instances":[
      {"name":"V1","model":"vsource","nodes":["in","0"],"params":{"dc":"5"}},
      {"name":"R1","model":"resistor","nodes":["in","out"],"params":{"r":"1k"}},
      {"name":"R2","model":"resistor","nodes":["out","0"],"params":{"r":"1k"}}
    ]}"#;
    let result = parse(run_op(netlist));
    assert_eq!(result["ok"], true);
    let out = result["result"]["nodes"]["out"].as_f64().unwrap();
    assert!((out - 2.5).abs() < 1e-6);
    assert_eq!(parse(run_op("{"))["ok"], false);
  }

  #[test]
  fn run_tran_charges_capacitor() {
    let netlist = r#"{"instances":[
      {"name":"V1","model":"vsource","nodes":["in","0"],"params":{"wave":2,"dc":0,"level":1,"width":1,"period":0}},
      {"name":"R1","model":"resistor","nodes":["in","out"],"params":{"r":"1k"}},
      {"name":"C1","model":"capacitor","nodes":["out","0"],"params":{"c":"1u"}}
    ]}"#;
    let result = parse(run_tran(netlist, r#"{"tstop":5e-3,"method":"gear2"}"#));
    assert_eq!(result["ok"], true);
    let out = result["result"]["nodes"]["out"].as_array().unwrap();
    assert!((out.last().unwrap().as_f64().unwrap() - 0.9933).abs() < 1e-3);
    assert_eq!(
      parse(run_tran(netlist, r#"{"tstop":-1}"#))["error"],
      "Stop time must be positive"
    );
    assert!(
      parse(run_tran(netlist, r#"{"method":"rk4"}"#))["error"]
        .as_str()
        .unwrap()
        .starts_with("Bad options")
    );
  }

  #[test]
  fn session_streams_rows() {
    let netlist = r#"{"instances":[
      {"name":"V1","model":"vsource","nodes":["in","0"],"params":{"dc":2}},
      {"name":"R1","model":"resistor","nodes":["in","0"],"params":{"r":"1k"}}
    ]}"#;
    let info = parse(tran_start(netlist, r#"{"tstop":1e-3}"#));
    assert_eq!(info["ok"], true);
    let result = &info["result"];
    assert_eq!(result["nodeCount"], 1);
    assert_eq!(result["devices"][1]["name"], "R1");
    let stride = 1 + result["names"].as_array().unwrap().len() + 4;
    let rows = tran_advance(5e-4, 1000, true).unwrap();
    assert_eq!(rows.len() % stride, 0);
    let last = &rows[rows.len() - stride..];
    assert!(last[0] >= 5e-4);
    assert!((last[1] - 2.0).abs() < 1e-9);
    assert!((last[stride - 2] - 2e-3).abs() < 1e-9);
    tran_advance(1.0, 1000, false).unwrap();
    assert_eq!(parse(tran_status())["result"]["done"], true);
    tran_stop();
    assert_eq!(
      tran_advance(1.0, 1, false).unwrap_err(),
      "No simulation running"
    );
  }
}
