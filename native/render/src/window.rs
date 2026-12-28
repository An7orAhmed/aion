use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Sel};
use objc2::{define_class, msg_send, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{NSBackingStoreType, NSPanel, NSScreen, NSWindowOcclusionState, NSWindowStyleMask};
use objc2_foundation::{NSPoint, NSRect, NSSize};

define_class!(
  #[unsafe(super(NSPanel))]
  #[thread_kind = MainThreadOnly]
  #[name = "AionHiddenWindow"]
  pub struct HiddenWindow;

  impl HiddenWindow {
    #[unsafe(method(isKeyWindow))]
    fn is_key_window(&self) -> bool {
      true
    }

    #[unsafe(method(isMainWindow))]
    fn is_main_window(&self) -> bool {
      true
    }

    #[unsafe(method(isVisible))]
    fn is_visible(&self) -> bool {
      true
    }

    #[unsafe(method(occlusionState))]
    fn occlusion_state(&self) -> NSWindowOcclusionState {
      NSWindowOcclusionState::Visible
    }

    #[unsafe(method_id(screen))]
    fn screen(&self) -> Option<Retained<NSScreen>> {
      NSScreen::mainScreen(self.mtm())
    }

    #[unsafe(method(canBecomeKeyWindow))]
    fn can_become_key_window(&self) -> bool {
      true
    }

    #[unsafe(method(makeKeyWindow))]
    fn make_key_window(&self) {}

    #[unsafe(method(makeKeyAndOrderFront:))]
    fn make_key_and_order_front(&self, _sender: Option<&AnyObject>) {}

    #[unsafe(method(noResponderFor:))]
    fn no_responder_for(&self, _event: Sel) {}
  }
);

pub fn hidden_window(mtm: MainThreadMarker, size: NSSize) -> Retained<HiddenWindow> {
  let frame = NSRect::new(NSPoint::ZERO, size);
  let window: Retained<HiddenWindow> = unsafe {
    msg_send![HiddenWindow::alloc(mtm), initWithContentRect: frame, styleMask: NSWindowStyleMask::Borderless | NSWindowStyleMask::NonactivatingPanel, backing: NSBackingStoreType::Buffered, defer: false]
  };
  unsafe { window.setReleasedWhenClosed(false) };
  window
}
