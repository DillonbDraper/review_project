"""Test driver only: send native input to an explicitly named private Xvfb display."""
import ctypes
import os
import sys

name = sys.argv[1]
if name != ":103" or os.environ.get("DISPLAY") != name:
    raise SystemExit("Only the private test display :103 is allowed")

x11 = ctypes.CDLL(os.environ.get("RECORDING_X11", "libX11.so.6"))
xtst = ctypes.CDLL(os.environ.get("RECORDING_XTST", "libXtst.so.6"))
x11.XOpenDisplay.argtypes = [ctypes.c_char_p]
x11.XOpenDisplay.restype = ctypes.c_void_p
display = x11.XOpenDisplay(name.encode())
if not display:
    raise SystemExit("Private display unavailable")
x11.XFlush.argtypes = [ctypes.c_void_p]
x11.XCloseDisplay.argtypes = [ctypes.c_void_p]
xtst.XTestFakeMotionEvent.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_ulong]
xtst.XTestFakeButtonEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]
if sys.argv[2] == "click":
    x, y = map(int, sys.argv[3:5])
    if not (0 <= x < 1920 and 0 <= y < 1440):
        raise SystemExit("Coordinate outside private display")
    xtst.XTestFakeMotionEvent(display, -1, x, y, 0)
    xtst.XTestFakeButtonEvent(display, 1, 1, 0)
    xtst.XTestFakeButtonEvent(display, 1, 0, 0)
elif sys.argv[2] in ("windows", "raise-firefox", "focus-firefox") and name == ":103":
    word = ctypes.c_ulong
    x11.XDefaultRootWindow.argtypes = [ctypes.c_void_p]
    x11.XDefaultRootWindow.restype = word
    x11.XQueryTree.argtypes = [ctypes.c_void_p, word, ctypes.POINTER(word), ctypes.POINTER(word), ctypes.POINTER(ctypes.POINTER(word)), ctypes.POINTER(ctypes.c_uint)]
    x11.XFetchName.argtypes = [ctypes.c_void_p, word, ctypes.POINTER(ctypes.c_char_p)]
    x11.XRaiseWindow.argtypes = [ctypes.c_void_p, word]
    x11.XGetGeometry.argtypes = [ctypes.c_void_p,word,ctypes.POINTER(word),ctypes.POINTER(ctypes.c_int),ctypes.POINTER(ctypes.c_int),ctypes.POINTER(ctypes.c_uint),ctypes.POINTER(ctypes.c_uint),ctypes.POINTER(ctypes.c_uint),ctypes.POINTER(ctypes.c_uint)]
    x11.XInternAtom.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int]
    x11.XInternAtom.restype = word
    x11.XGetWindowProperty.argtypes = [ctypes.c_void_p, word, word, ctypes.c_long, ctypes.c_long, ctypes.c_int, word, ctypes.POINTER(word), ctypes.POINTER(ctypes.c_int), ctypes.POINTER(word), ctypes.POINTER(word), ctypes.POINTER(ctypes.c_void_p)]
    x11.XSetInputFocus.argtypes = [ctypes.c_void_p, word, ctypes.c_int, word]
    class WindowAttributes(ctypes.Structure):
        _fields_ = [("x",ctypes.c_int),("y",ctypes.c_int),("width",ctypes.c_int),("height",ctypes.c_int),
                    ("border_width",ctypes.c_int),("depth",ctypes.c_int),("visual",ctypes.c_void_p),
                    ("root",word),("window_class",ctypes.c_int),("bit_gravity",ctypes.c_int),
                    ("win_gravity",ctypes.c_int),("backing_store",ctypes.c_int),("backing_planes",word),
                    ("backing_pixel",word),("save_under",ctypes.c_int),("colormap",word),
                    ("map_installed",ctypes.c_int),("map_state",ctypes.c_int),("all_event_masks",ctypes.c_long),
                    ("your_event_mask",ctypes.c_long),("do_not_propagate_mask",ctypes.c_long),
                    ("override_redirect",ctypes.c_int),("screen",ctypes.c_void_p)]
    x11.XGetWindowAttributes.argtypes = [ctypes.c_void_p, word, ctypes.POINTER(WindowAttributes)]
    root = x11.XDefaultRootWindow(display)
    a, b, count = word(), word(), ctypes.c_uint()
    children = ctypes.POINTER(word)()
    firefox_popups = []
    x11.XQueryTree(display, root, ctypes.byref(a), ctypes.byref(b), ctypes.byref(children), ctypes.byref(count))
    for i in range(count.value):
        attributes = WindowAttributes()
        if not x11.XGetWindowAttributes(display, children[i], ctypes.byref(attributes)) or attributes.map_state != 2:
            continue
        title = ctypes.c_char_p()
        x11.XFetchName(display, children[i], ctypes.byref(title))
        text = title.value.decode(errors="replace") if title.value else ""
        actual, fmt, length, after, value = word(), ctypes.c_int(), word(), word(), ctypes.c_void_p()
        x11.XGetWindowProperty(display, children[i], x11.XInternAtom(display, b"_NET_WM_NAME", 0), 0, 1024, 0, 0, ctypes.byref(actual), ctypes.byref(fmt), ctypes.byref(length), ctypes.byref(after), ctypes.byref(value))
        if value.value and fmt.value == 8:
            text = ctypes.string_at(value, length.value).decode(errors="replace")
        if sys.argv[2] == "windows" and text:
            gr=word();gx=ctypes.c_int();gy=ctypes.c_int();gw=ctypes.c_uint();gh=ctypes.c_uint();gb=ctypes.c_uint();gd=ctypes.c_uint()
            x11.XGetGeometry(display,children[i],ctypes.byref(gr),ctypes.byref(gx),ctypes.byref(gy),ctypes.byref(gw),ctypes.byref(gh),ctypes.byref(gb),ctypes.byref(gd))
            print(children[i],(gx.value,gy.value,gw.value,gh.value),text[:120])
        elif sys.argv[2] == "raise-firefox" and "Firefox" in text:
            x11.XRaiseWindow(display, children[i])
            if text == "Firefox":
                firefox_popups.append(children[i])
        elif sys.argv[2] == "focus-firefox" and "Mozilla Firefox" in text:
            x11.XRaiseWindow(display, children[i])
            x11.XSetInputFocus(display, children[i], 1, 0)
            # GDK observes the EWMH active-window property as well as X focus.
            # The private minimal manager needs this explicit notification.
            x11.XChangeProperty.argtypes = [ctypes.c_void_p, word, word, word, ctypes.c_int, ctypes.c_int, ctypes.c_void_p, ctypes.c_int]
            target = word(children[i])
            x11.XChangeProperty(display, root, x11.XInternAtom(display, b"_NET_ACTIVE_WINDOW", 0), x11.XInternAtom(display, b"WINDOW", 0), 32, 0, ctypes.byref(target), 1)
    # Override-redirect permission panels must remain above their main window.
    for popup in firefox_popups:
        x11.XRaiseWindow(display, popup)
else:
    raise SystemExit("Unknown X11 action")
x11.XFlush(display)
x11.XCloseDisplay(display)
