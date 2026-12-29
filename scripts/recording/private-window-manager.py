"""Minimal test-only X11 focus/configure manager, restricted to private :103."""
import ctypes as C
import os

if os.environ.get("DISPLAY") != ":103":
    raise SystemExit("Refusing any display other than the owned :103")
x = C.CDLL(os.environ.get("RECORDING_X11", "libX11.so.6"))
L = C.c_ulong
class Any(C.Structure):
    _fields_ = [("type", C.c_int), ("serial", L), ("send_event", C.c_int), ("display", C.c_void_p), ("window", L)]
class MapRequest(C.Structure):
    _fields_ = Any._fields_[:-1] + [("parent", L), ("window", L)]
class Configure(C.Structure):
    _fields_ = Any._fields_[:-1] + [("parent", L), ("window", L), ("x", C.c_int), ("y", C.c_int), ("width", C.c_int), ("height", C.c_int), ("border_width", C.c_int), ("above", L), ("detail", C.c_int), ("value_mask", L)]
class Data(C.Union):
    _fields_ = [("b", C.c_char * 20), ("s", C.c_short * 10), ("l", C.c_long * 5)]
class Client(C.Structure):
    _fields_ = Any._fields_ + [("message_type", L), ("format", C.c_int), ("data", Data)]
class Event(C.Union):
    _fields_ = [("type", C.c_int), ("any", Any), ("map", MapRequest), ("configure", Configure), ("client", Client), ("pad", C.c_long * 24)]
class Changes(C.Structure):
    _fields_ = [("x", C.c_int), ("y", C.c_int), ("width", C.c_int), ("height", C.c_int), ("border_width", C.c_int), ("sibling", L), ("stack_mode", C.c_int)]
x.XOpenDisplay.argtypes = [C.c_char_p]; x.XOpenDisplay.restype = C.c_void_p
d = x.XOpenDisplay(b":103")
if not d: raise SystemExit("Owned display unavailable")
for name, args, result in [
    ("XDefaultRootWindow", [C.c_void_p], L), ("XSelectInput", [C.c_void_p,L,C.c_long], C.c_int),
    ("XInternAtom", [C.c_void_p,C.c_char_p,C.c_int],L), ("XNextEvent", [C.c_void_p,C.POINTER(Event)],C.c_int),
    ("XMapRaised", [C.c_void_p,L],C.c_int), ("XRaiseWindow", [C.c_void_p,L],C.c_int),
    ("XSetInputFocus", [C.c_void_p,L,C.c_int,L],C.c_int), ("XConfigureWindow",[C.c_void_p,L,C.c_uint,C.POINTER(Changes)],C.c_int),
    ("XChangeProperty",[C.c_void_p,L,L,L,C.c_int,C.c_int,C.c_void_p,C.c_int],C.c_int),
    ("XFlush",[C.c_void_p],C.c_int), ("XQueryTree",[C.c_void_p,L,C.POINTER(L),C.POINTER(L),C.POINTER(C.POINTER(L)),C.POINTER(C.c_uint)],C.c_int),
    ("XFree",[C.c_void_p],C.c_int),
]:
    fn = getattr(x,name); fn.argtypes=args; fn.restype=result
root=x.XDefaultRootWindow(d)
atom=lambda s:x.XInternAtom(d,s.encode(),0)
active=atom("_NET_ACTIVE_WINDOW")
wm_state=atom("WM_STATE")
normal=(L*2)(1,0)  # ICCCM NormalState, no icon window
supported=(L*1)(active)
x.XChangeProperty(d,root,atom("_NET_SUPPORTED"),atom("ATOM"),32,0,C.cast(supported,C.c_void_p),1)
x.XSelectInput(d,root,(1<<20)|(1<<19))
rr=L(); parent=L(); children=C.POINTER(L)(); count=C.c_uint()
x.XQueryTree(d,root,C.byref(rr),C.byref(parent),C.byref(children),C.byref(count))
for i in range(count.value): x.XMapRaised(d,children[i])
x.XFree(children); x.XFlush(d)
print("Private :103 configure/focus manager ready",flush=True)
event=Event()
while True:
    x.XNextEvent(d,C.byref(event))
    if event.type==20:
        # WebRTC enumerates managed windows by WM_STATE on X11.
        x.XChangeProperty(d,event.map.window,wm_state,wm_state,32,0,C.cast(normal,C.c_void_p),2)
        x.XMapRaised(d,event.map.window)
        x.XSetInputFocus(d,event.map.window,1,0)
    elif event.type==23:
        e=event.configure
        change=Changes(e.x,e.y,e.width,e.height,e.border_width,e.above,e.detail)
        x.XConfigureWindow(d,e.window,e.value_mask,C.byref(change))
    elif event.type==33 and event.client.message_type==active:
        x.XRaiseWindow(d,event.client.window)
        x.XSetInputFocus(d,event.client.window,1,0)
        target=L(event.client.window)
        x.XChangeProperty(d,root,active,atom("WINDOW"),32,0,C.cast(C.byref(target),C.c_void_p),1)
    x.XFlush(d)
