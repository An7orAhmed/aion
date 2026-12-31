use std::path::{Path, PathBuf};

use objc2::rc::Retained;
use objc2::runtime::{NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{define_class, msg_send, AnyThread, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{NSApplication, NSDragOperation, NSDraggingContext, NSDraggingItem, NSDraggingSession, NSDraggingSource, NSImage, NSWindow, NSWorkspace};
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use objc2_foundation::{NSArray, NSString, NSURL};
use tauri::{AppHandle, Manager, WebviewWindow};

define_class!(
  #[unsafe(super(NSObject))]
  #[thread_kind = MainThreadOnly]
  #[name = "AionDragSource"]
  struct DragSource;

  unsafe impl NSObjectProtocol for DragSource {}

  unsafe impl NSDraggingSource for DragSource {
    #[unsafe(method(draggingSession:sourceOperationMaskForDraggingContext:))]
    fn operation_mask(&self, _session: &NSDraggingSession, _context: NSDraggingContext) -> NSDragOperation {
      NSDragOperation::Copy
    }
  }
);

fn resolve_home_file(app: &AppHandle, raw: &str) -> Option<PathBuf> {
  let home = app.path().home_dir().ok()?.canonicalize().ok()?;
  let expanded = if let Some(rest) = raw.strip_prefix("~/") {
    home.join(rest)
  } else {
    PathBuf::from(raw)
  };
  let real = expanded.canonicalize().ok()?;
  if !real.is_file() || !real.starts_with(&home) {
    return None;
  }
  Some(real)
}

fn drag_icon(file: &Path, preview: Option<&Path>) -> (Retained<NSImage>, CGSize) {
  if let Some(path) = preview.and_then(|p| p.to_str()) {
    let ns = NSString::from_str(path);
    if let Some(image) = NSImage::initWithContentsOfFile(NSImage::alloc(), &ns) {
      let size = image.size();
      if size.width > 0.0 && size.height > 0.0 {
        let scale = (128.0 / size.width).min(128.0 / size.height).min(1.0);
        return (image, CGSize::new(size.width * scale, size.height * scale));
      }
    }
  }
  let icon = NSWorkspace::sharedWorkspace().iconForFile(&NSString::from_str(&file.to_string_lossy()));
  (icon, CGSize::new(64.0, 64.0))
}

pub fn start(app: &AppHandle, window: &WebviewWindow, path: String, image: Option<String>) {
  let Some(file) = resolve_home_file(app, &path) else { return };
  let preview = image.as_deref().and_then(|raw| resolve_home_file(app, raw));
  let handle = window.clone();
  let _ = window.run_on_main_thread(move || {
    let _ = objc2::exception::catch(std::panic::AssertUnwindSafe(|| {
      let Some(mtm) = MainThreadMarker::new() else { return };
      let Ok(raw_window) = handle.ns_window() else { return };
      let ns_window = unsafe { &*(raw_window as *const NSWindow) };
      let Some(event) = NSApplication::sharedApplication(mtm).currentEvent() else { return };
      let Some(view) = ns_window.contentView() else { return };
      let url = NSURL::fileURLWithPath(&NSString::from_str(&file.to_string_lossy()));
      let item = NSDraggingItem::initWithPasteboardWriter(NSDraggingItem::alloc(), ProtocolObject::from_ref(&*url));
      let (icon, size) = drag_icon(&file, preview.as_deref());
      let at = view.convertPoint_fromView(event.locationInWindow(), None);
      let frame = CGRect::new(CGPoint::new(at.x - size.width / 2.0, at.y - size.height / 2.0), size);
      unsafe { item.setDraggingFrame_contents(frame, Some(&*icon)) };
      let source: Retained<DragSource> = unsafe { msg_send![DragSource::alloc(mtm), init] };
      let items = NSArray::from_retained_slice(&[item]);
      let _ = view.beginDraggingSessionWithItems_event_source(&items, &event, ProtocolObject::from_ref(&*source));
      std::mem::forget(source);
    }));
  });
}
