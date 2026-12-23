//! What a browser needs besides [`crate::robot_link`], whose functions it calls as they are: memory for the arrays, and
//! the reason after a panic. A panic can't be caught in WebAssembly. It stops the call with a trap, and that copy of the
//! module must not be used again (`editor/core/src/rust.ts` starts another).

use std::cell::RefCell;

thread_local! {
    static PANIC: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// Room for `count` doubles. Give it back with [`myelin_free`].
#[no_mangle]
pub extern "C" fn myelin_alloc(count: usize) -> *mut f64 {
    Box::into_raw(vec![0.0f64; count].into_boxed_slice()).cast()
}

/// # Safety
/// `numbers` came from [`myelin_alloc`] with the same `count` and isn't used again.
#[no_mangle]
pub unsafe extern "C" fn myelin_free(numbers: *mut f64, count: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(numbers, count)));
}

/// Keeps the message of any panic from now on, for [`myelin_panic`].
#[no_mangle]
pub extern "C" fn myelin_start() {
    std::panic::set_hook(Box::new(|info| {
        PANIC.with(|p| {
            let mut text = info.to_string().into_bytes();
            text.push(0);
            *p.borrow_mut() = text;
        });
    }));
}

/// The last panic's message, UTF-8 ending in a zero, or null.
#[no_mangle]
pub extern "C" fn myelin_panic() -> *const u8 {
    PANIC.with(|p| if p.borrow().is_empty() { std::ptr::null() } else { p.borrow().as_ptr() })
}
