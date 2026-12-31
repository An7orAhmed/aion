use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::ffi::c_void;
use std::io::Write;

use base64::Engine;
use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool, ProtocolObject};
use objc2::{define_class, msg_send, sel, AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{NSAppearance, NSAppearanceCustomization, NSBitmapImageFileType, NSBitmapImageRep, NSEvent, NSEventModifierFlags, NSEventType, NSImage, NSPrintInfo, NSPrintJobSavingURL, NSPrintOperation, NSPrintSaveJob};
use objc2_foundation::{NSDictionary, NSError, NSNumber, NSObject, NSObjectProtocol, NSPoint, NSProcessInfo, NSRange, NSRect, NSSize, NSString, NSURLRequest, NSURL};
use objc2_web_kit::{WKContentWorld, WKFrameInfo, WKNavigation, WKNavigationAction, WKNavigationDelegate, WKSnapshotConfiguration, WKUIDelegate, WKUserScript, WKUserScriptInjectionTime, WKWebView, WKWebViewConfiguration, WKWebsiteDataStore, WKWindowFeatures};
use serde_json::{json, Value};

use crate::window::{hidden_window, HiddenWindow};

type Answer = Result<Value, String>;
const POINTS_PER_MM: f64 = 72.0 / 25.4;
const AUDIO_MUTED: usize = 1;
const NOT_FOUND: usize = isize::MAX as usize;

struct Page {
  view: Retained<WKWebView>,
  window: Retained<HiddenWindow>,
  delegate: Retained<Delegate>,
}

#[derive(Default)]
struct State {
  number: Cell<u64>,
  loading: Cell<Option<u64>>,
  printing: Cell<Option<u64>>,
  dialogs: RefCell<Vec<Value>>,
}

thread_local! {
  static PAGES: RefCell<HashMap<u64, Page>> = RefCell::default();
  static NEXT: Cell<u64> = const { Cell::new(1) };
}

fn reply(id: u64, answer: Answer) {
  let line = match answer {
    Ok(value) => json!({ "id": id, "result": value }),
    Err(error) => json!({ "id": id, "error": error }),
  };
  let mut out = std::io::stdout().lock();
  if writeln!(out, "{line}").and_then(|_| out.flush()).is_err() {
    std::process::exit(0);
  }
}

define_class!(
  #[unsafe(super(NSObject))]
  #[thread_kind = MainThreadOnly]
  #[name = "AionPageDelegate"]
  #[ivars = State]
  struct Delegate;

  unsafe impl NSObjectProtocol for Delegate {}

  unsafe impl WKNavigationDelegate for Delegate {
    #[unsafe(method(webView:didFinishNavigation:))]
    fn finished(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>) {
      self.loaded(Ok(Value::Null));
    }

    #[unsafe(method(webView:didFailNavigation:withError:))]
    fn failed(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>, error: &NSError) {
      self.loaded(Err(error.localizedDescription().to_string()));
    }

    #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
    fn failed_early(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>, error: &NSError) {
      self.loaded(Err(error.localizedDescription().to_string()));
    }

    #[unsafe(method(webViewWebContentProcessDidTerminate:))]
    fn crashed(&self, _view: &WKWebView) {
      self.loaded(Err("The page crashed".into()));
    }
  }

  unsafe impl WKUIDelegate for Delegate {
    #[unsafe(method_id(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:))]
    fn popup(&self, _view: &WKWebView, configuration: &WKWebViewConfiguration, _action: &WKNavigationAction, features: &WKWindowFeatures) -> Option<Retained<WKWebView>> {
      let side = |value: Option<Retained<NSNumber>>, usual: f64| value.map_or(usual, |number| number.doubleValue());
      let size = unsafe { NSSize::new(side(features.width(), 1200.0), side(features.height(), 800.0)) };
      let number = open(self.mtm(), configuration, size);
      PAGES.with_borrow(|pages| pages.get(&number).map(|page| page.view.clone()))
    }

    #[unsafe(method(webViewDidClose:))]
    fn closed(&self, _view: &WKWebView) {
      close(self.ivars().number.get());
    }

    #[unsafe(method(webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:))]
    fn alert(&self, _view: &WKWebView, message: &NSString, _frame: &WKFrameInfo, done: &block2::DynBlock<dyn Fn()>) {
      self.note("alert", message);
      done.call(());
    }

    #[unsafe(method(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:))]
    fn confirm(&self, _view: &WKWebView, message: &NSString, _frame: &WKFrameInfo, done: &block2::DynBlock<dyn Fn(Bool)>) {
      self.note("confirm", message);
      done.call((Bool::YES,));
    }
  }

  impl Delegate {
    #[unsafe(method(printed:success:context:))]
    fn printed(&self, _operation: &NSPrintOperation, success: bool, _context: *mut c_void) {
      if let Some(id) = self.ivars().printing.take() {
        reply(id, if success { Ok(Value::Null) } else { Err("The PDF was not made".into()) });
      }
    }
  }
);

impl Delegate {
  fn new(mtm: MainThreadMarker, number: u64) -> Retained<Self> {
    let this = Self::alloc(mtm).set_ivars(State { number: Cell::new(number), ..State::default() });
    unsafe { msg_send![super(this), init] }
  }

  fn loaded(&self, answer: Answer) {
    if let Some(id) = self.ivars().loading.take() {
      reply(id, answer);
    }
  }

  fn note(&self, kind: &str, message: &NSString) {
    self.ivars().dialogs.borrow_mut().push(json!({ "type": kind, "message": message.to_string() }));
  }
}

fn open(mtm: MainThreadMarker, configuration: &WKWebViewConfiguration, size: NSSize) -> u64 {
  let number = NEXT.replace(NEXT.get() + 1);
  let window = hidden_window(mtm, size);
  let view = unsafe { WKWebView::initWithFrame_configuration(WKWebView::alloc(mtm), NSRect::new(NSPoint::ZERO, size), configuration) };
  let delegate = Delegate::new(mtm, number);
  unsafe {
    view.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    view.setUIDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    if view.respondsToSelector(sel!(_setWindowOcclusionDetectionEnabled:)) {
      let _: () = msg_send![&view, _setWindowOcclusionDetectionEnabled: false];
    }
    if view.respondsToSelector(sel!(_setPageMuted:)) {
      let _: () = msg_send![&view, _setPageMuted: AUDIO_MUTED];
    }
  }
  window.setContentView(Some(&view));
  window.makeFirstResponder(Some(&view));
  PAGES.with_borrow_mut(|pages| pages.insert(number, Page { view, window, delegate }));
  number
}

fn close(number: u64) {
  if let Some(page) = PAGES.with_borrow_mut(|pages| pages.remove(&number)) {
    page.delegate.loaded(Err("The page was closed".into()));
    page.window.setContentView(None);
  }
}

fn run(id: u64, view: &WKWebView, code: &str, mtm: MainThreadMarker) {
  let body = NSString::from_str(&format!("const value = await (async () => {{ {code}\n }})(); return JSON.stringify(value === undefined ? null : value)"));
  let done = RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
    let answer = match unsafe { error.as_ref() } {
      Some(error) => Err(script_error(error)),
      None => unsafe { value.as_ref() }
        .and_then(|value| value.downcast_ref::<NSString>())
        .map_or(Ok(Value::Null), |text| serde_json::from_str(&text.to_string()).map_err(|error| error.to_string())),
    };
    reply(id, answer);
  });
  unsafe { view.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(&body, None, None, &WKContentWorld::pageWorld(mtm), Some(&done)) };
}

fn script_error(error: &NSError) -> String {
  error
    .userInfo()
    .objectForKey(&NSString::from_str("WKJavaScriptExceptionMessage"))
    .and_then(|value| value.downcast::<NSString>().ok())
    .map_or_else(|| error.localizedDescription().to_string(), |text| text.to_string())
}

fn shot(id: u64, page: &Page, kind: &str, quality: f64, scale: f64, mtm: MainThreadMarker) {
  let is_png = kind == "png";
  let size = page.view.frame().size;
  let done = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
    let answer = unsafe { image.as_ref() }
      .and_then(|image| encode(image, is_png, quality))
      .map(Value::String)
      .ok_or_else(|| unsafe { error.as_ref() }.map_or("No picture".to_string(), |error| error.localizedDescription().to_string()));
    reply(id, answer);
  });
  unsafe {
    let options = WKSnapshotConfiguration::new(mtm);
    options.setAfterScreenUpdates(true);
    options.setSnapshotWidth(Some(&NSNumber::new_f64(size.width * scale / page.window.backingScaleFactor())));
    page.view.takeSnapshotWithConfiguration_completionHandler(Some(&options), &done);
  }
}

fn encode(image: &NSImage, is_png: bool, quality: f64) -> Option<String> {
  let picture = unsafe { image.CGImageForProposedRect_context_hints(std::ptr::null_mut(), None, None) }?;
  let bitmap = NSBitmapImageRep::initWithCGImage(NSBitmapImageRep::alloc(), &picture);
  let kind = if is_png { NSBitmapImageFileType::PNG } else { NSBitmapImageFileType::JPEG };
  let quality = NSNumber::new_f64(quality);
  let key = unsafe { objc2_app_kit::NSImageCompressionFactor };
  let options = NSDictionary::from_slices(&[key], &[quality.as_ref() as &AnyObject]);
  let data = unsafe { bitmap.representationUsingType_properties(kind, &options) }?;
  Some(base64::engine::general_purpose::STANDARD.encode(data.to_vec()))
}

fn pdf(id: u64, page: &Page, request: &Value) {
  let side = |key: &str, usual: f64| request[key].as_f64().unwrap_or(usual) * POINTS_PER_MM;
  let paper = NSSize::new(side("paperWidth", 210.0), side("paperHeight", 297.0));
  let margin = side("margin", 0.0);
  let target = NSURL::fileURLWithPath(&NSString::from_str(request["file"].as_str().unwrap_or_default()));
  unsafe {
    let info = NSPrintInfo::new();
    info.setPaperSize(paper);
    info.setTopMargin(margin);
    info.setBottomMargin(margin);
    info.setLeftMargin(margin);
    info.setRightMargin(margin);
    info.setHorizontallyCentered(false);
    info.setVerticallyCentered(false);
    info.setJobDisposition(NSPrintSaveJob);
    let _: () = msg_send![&info.dictionary(), setObject: &*target, forKey: NSPrintJobSavingURL];
    let operation = page.view.printOperationWithPrintInfo(&info);
    operation.setShowsPrintPanel(false);
    operation.setShowsProgressPanel(false);
    operation.setCanSpawnSeparateThread(true);
    if let Some(view) = operation.view() {
      view.setFrame(NSRect::new(NSPoint::ZERO, paper));
    }
    page.delegate.ivars().printing.set(Some(id));
    operation.runOperationModalForWindow_delegate_didRunSelector_contextInfo(&page.window, Some(&page.delegate), Some(sel!(printed:success:context:)), std::ptr::null_mut());
  }
}

fn mouse(id: u64, page: &Page, request: &Value) -> Result<(), String> {
  let kind = match request["kind"].as_str() {
    Some("down") => NSEventType::LeftMouseDown,
    Some("up") => NSEventType::LeftMouseUp,
    Some("drag") => NSEventType::LeftMouseDragged,
    Some("move") => NSEventType::MouseMoved,
    _ => return Err("Unknown mouse event".into()),
  };
  let (x, y) = (request["x"].as_f64().unwrap_or(0.0), request["y"].as_f64().unwrap_or(0.0));
  let spot = NSPoint::new(x, page.view.frame().size.height - y);
  let time = NSProcessInfo::processInfo().systemUptime();
  let event = NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(kind, spot, NSEventModifierFlags::empty(), time, page.window.windowNumber(), None, 0, 1, 1.0).ok_or("No event")?;
  match kind {
    NSEventType::LeftMouseDown => page.view.mouseDown(&event),
    NSEventType::LeftMouseUp => page.view.mouseUp(&event),
    NSEventType::LeftMouseDragged => page.view.mouseDragged(&event),
    _ => page.view.mouseMoved(&event),
  }
  if page.view.respondsToSelector(sel!(_doAfterProcessingAllPendingMouseEvents:)) {
    let done = RcBlock::new(move || reply(id, Ok(Value::Null)));
    let _: () = unsafe { msg_send![&page.view, _doAfterProcessingAllPendingMouseEvents: &*done] };
  } else {
    reply(id, Ok(Value::Null));
  }
  Ok(())
}

fn key(page: &Page, request: &Value) -> Result<(), String> {
  let code = request["code"].as_u64().ok_or("Unknown key")? as u16;
  let text = NSString::from_str(request["text"].as_str().unwrap_or_default());
  let flags = if request["shift"].as_bool().unwrap_or(false) { NSEventModifierFlags::Shift } else { NSEventModifierFlags::empty() };
  for kind in [NSEventType::KeyDown, NSEventType::KeyUp] {
    let time = NSProcessInfo::processInfo().systemUptime();
    let event = NSEvent::keyEventWithType_location_modifierFlags_timestamp_windowNumber_context_characters_charactersIgnoringModifiers_isARepeat_keyCode(kind, NSPoint::ZERO, flags, time, page.window.windowNumber(), None, &text, &text, false, code).ok_or("No event")?;
    if kind == NSEventType::KeyDown {
      page.view.keyDown(&event);
    } else {
      page.view.keyUp(&event);
    }
  }
  Ok(())
}

fn dress(page: &Page, request: &Value) {
  if let Some(theme) = request["theme"].as_str() {
    let name = if theme == "dark" { unsafe { objc2_app_kit::NSAppearanceNameDarkAqua } } else { unsafe { objc2_app_kit::NSAppearanceNameAqua } };
    page.view.setAppearance(NSAppearance::appearanceNamed(name).as_deref());
  }
  if let Some(agent) = request["agent"].as_str() {
    let agent = (!agent.is_empty()).then(|| NSString::from_str(agent));
    unsafe { page.view.setCustomUserAgent(agent.as_deref()) };
  }
}

fn load(id: u64, page: &Page, request: &Value) -> Result<(), String> {
  let started = unsafe {
    if let Some(html) = request["html"].as_str() {
      page.delegate.ivars().loading.set(Some(id));
      page.view.loadHTMLString_baseURL(&NSString::from_str(html), None)
    } else {
      let address = request["url"].as_str().unwrap_or_default();
      let url = NSURL::URLWithString(&NSString::from_str(address)).ok_or("Bad address")?;
      page.delegate.ivars().loading.set(Some(id));
      if url.isFileURL() {
        page.view.loadFileURL_allowingReadAccessToURL(&url, &url)
      } else {
        page.view.loadRequest(&NSURLRequest::requestWithURL(&url))
      }
    }
  };
  if started.is_none() {
    page.delegate.loaded(Err("The page did not start".into()));
  }
  Ok(())
}

pub fn handle(line: &str) {
  let Ok(request) = serde_json::from_str::<Value>(line) else { return };
  let Some(id) = request["id"].as_u64() else { return };
  if let Err(error) = act(id, &request) {
    reply(id, Err(error));
  }
}

fn act(id: u64, request: &Value) -> Result<(), String> {
  let mtm = MainThreadMarker::new().ok_or("Not on the main thread")?;
  let size = NSSize::new(request["width"].as_f64().unwrap_or(1200.0), request["height"].as_f64().unwrap_or(800.0));
  let number = request["page"].as_u64().unwrap_or(0);
  match request["op"].as_str().unwrap_or_default() {
    "open" => {
      let number = unsafe {
        let configuration = WKWebViewConfiguration::new(mtm);
        configuration.setWebsiteDataStore(&WKWebsiteDataStore::nonPersistentDataStore(mtm));
        configuration.preferences().setJavaScriptCanOpenWindowsAutomatically(true);
        configuration.preferences().setShouldPrintBackgrounds(true);
        if let Some(script) = request["script"].as_str() {
          let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly(WKUserScript::alloc(mtm), &NSString::from_str(script), WKUserScriptInjectionTime::AtDocumentStart, true);
          configuration.userContentController().addUserScript(&script);
        }
        open(mtm, &configuration, size)
      };
      reply(id, Ok(json!(number)));
      return Ok(());
    }
    "close" => {
      close(number);
      reply(id, Ok(Value::Null));
      return Ok(());
    }
    _ => {}
  }
  let page = PAGES.with_borrow(|pages| pages.get(&number).map(|page| Page { view: page.view.clone(), window: page.window.clone(), delegate: page.delegate.clone() })).ok_or("No such page")?;
  match request["op"].as_str().unwrap_or_default() {
    "load" => load(id, &page, request)?,
    "run" => run(id, &page.view, request["code"].as_str().unwrap_or_default(), mtm),
    "shot" => shot(id, &page, request["type"].as_str().unwrap_or("png"), request["quality"].as_f64().unwrap_or(0.93), request["scale"].as_f64().unwrap_or(1.0), mtm),
    "pdf" => pdf(id, &page, request),
    "mouse" => mouse(id, &page, request)?,
    "type" => {
      let text = NSString::from_str(request["text"].as_str().unwrap_or_default());
      let _: () = unsafe { msg_send![&page.view, insertText: &*text, replacementRange: NSRange::new(NOT_FOUND, 0)] };
      reply(id, Ok(Value::Null));
    }
    "key" => {
      key(&page, request)?;
      reply(id, Ok(Value::Null));
    }
    "dress" => {
      dress(&page, request);
      reply(id, Ok(Value::Null));
    }
    "resize" => {
      page.window.setContentSize(size);
      reply(id, Ok(Value::Null));
    }
    "dialogs" => reply(id, Ok(json!(*page.delegate.ivars().dialogs.borrow()))),
    _ => return Err("Unknown op".into()),
  }
  Ok(())
}
