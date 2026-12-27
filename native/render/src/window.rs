use objc2::rc::Retained;
use objc2::{define_class, msg_send, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{NSBackingStoreType, NSWindow, NSWindowCollectionBehavior, NSWindowStyleMask};
use objc2_foundation::{NSPoint, NSRect, NSSize};

const BEHIND_EVERYTHING: isize = -2_147_483_000;

define_class!(
  #[unsafe(super(NSWindow))]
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

    #[unsafe(method(canBecomeKeyWindow))]
    fn can_become_key_window(&self) -> bool {
      true
    }
  }
);

pub fn hidden_window(mtm: MainThreadMarker, size: NSSize) -> Retained<HiddenWindow> {
  let frame = NSRect::new(NSPoint::ZERO, size);
  let window: Retained<HiddenWindow> = unsafe {
    msg_send![HiddenWindow::alloc(mtm), initWithContentRect: frame, styleMask: NSWindowStyleMask::Borderless, backing: NSBackingStoreType::Buffered, defer: false]
  };
  unsafe { window.setReleasedWhenClosed(false) };
  window.setAlphaValue(0.0);
  window.setIgnoresMouseEvents(true);
  window.setHasShadow(false);
  window.setLevel(BEHIND_EVERYTHING);
  window.setCollectionBehavior(NSWindowCollectionBehavior::CanJoinAllSpaces | NSWindowCollectionBehavior::Stationary | NSWindowCollectionBehavior::IgnoresCycle);
  window.setExcludedFromWindowsMenu(true);
  window
}
