#!/usr/bin/python3
"""The hologram window: a see-through layer above every app, on Wayland compositors with layer-shell.

Only the tools and the design pieces take clicks. The page reports their shapes through its title. If the page goes
quiet for 4 seconds the whole window lets clicks through, and it closes itself after HOLO_MINUTES."""
import ctypes
import json
import os
import sys
import time

root = os.environ.get("HOLO_GI_ROOT")
import gi  # noqa: E402

if root:
    gi.__path__.append(os.path.join(root, "usr/lib/python3/dist-packages/gi"))
try:
    gi.require_version("Gtk", "3.0")
    gi.require_version("GtkLayerShell", "0.1")
    gi.require_foreign("cairo")
    import cairo
    from gi.repository import Gdk, GLib, Gtk, GtkLayerShell as Layer
    webkit = ctypes.CDLL("libwebkit2gtk-4.1.so.0")
except (ImportError, ValueError, OSError) as e:
    sys.exit(f"missing a system library ({e}). See skills/ui-max/references/hologram.md, Install")

if Gdk.Display.get_default() is None:
    sys.exit("no Wayland desktop found. Run this from a session on the screen")


class RGBA(ctypes.Structure):
    _fields_ = [(c, ctypes.c_double) for c in "rgba"]


# WebKit is created by name, so the WebKit2 typelib is not needed.
webkit.webkit_web_view_get_type.restype = ctypes.c_size_t
webkit.webkit_web_view_get_type()
view = Gtk.Builder.new_from_string('<interface><object class="WebKitWebView" id="v"><property name="visible">1</property></object></interface>', -1).get_object("v")
pointer = ctypes.c_void_p(hash(view))
webkit.webkit_web_view_set_background_color(pointer, ctypes.byref(RGBA(0, 0, 0, 0)))

win = Gtk.Window()
visual = win.get_screen().get_rgba_visual()
if not Layer.is_supported() or visual is None:
    sys.exit("this desktop has no layer-shell support, so nothing can float above other apps")
win.set_app_paintable(True)
win.set_visual(visual)


def clear(_win, cr):
    cr.set_operator(cairo.OPERATOR_SOURCE)
    cr.set_source_rgba(0, 0, 0, 0)
    cr.paint()
    cr.set_operator(cairo.OPERATOR_OVER)


win.connect("draw", clear)
Layer.init_for_window(win)
Layer.set_namespace(win, "ui-max-hologram")
Layer.set_layer(win, Layer.Layer.OVERLAY)
Layer.set_exclusive_zone(win, -1)
for edge in (Layer.Edge.TOP, Layer.Edge.BOTTOM, Layer.Edge.LEFT, Layer.Edge.RIGHT):
    Layer.set_anchor(win, edge, True)
Layer.set_keyboard_mode(win, Layer.KeyboardMode.NONE)

shapes, keys, seen = [], False, time.monotonic()  # monotonic: a sleeping laptop is not a stuck page


def shape(*_):
    """A fresh Wayland surface takes every click until its region is set, so this runs on every map and resize."""
    surface = win.get_window()
    if surface:
        region = cairo.Region()
        for x, y, w, h in shapes:
            region.union(cairo.RectangleInt(x, y, w, h))
        surface.input_shape_combine_region(region, 0, 0)
    return False


for signal in ("realize", "size-allocate", "configure-event"):
    win.connect(signal, shape)
win.connect("map", lambda *_: (shape(), GLib.idle_add(shape)))


def heard(*_):
    global shapes, keys, seen
    try:
        said = json.loads(view.get_property("title") or "")
        new = [tuple(int(v) for v in r) for r in said["r"][:300] if len(r) == 4 and r[2] > 0 and r[3] > 0]
    except (ValueError, KeyError, TypeError):
        return
    if said.get("q"):
        return Gtk.main_quit()
    seen = time.monotonic()
    if new != shapes:
        shapes = new
        shape()
    if bool(said.get("k")) != keys:
        keys = not keys
        Layer.set_keyboard_mode(win, Layer.KeyboardMode.ON_DEMAND if keys else Layer.KeyboardMode.NONE)


webkit.webkit_web_view_terminate_web_process.argtypes = [ctypes.c_void_p]


def guard():
    global shapes
    quiet = time.monotonic() - seen
    if quiet > 12:  # stuck for good, for example a design with an endless loop
        webkit.webkit_web_view_terminate_web_process(pointer)
        return Gtk.main_quit()
    if shapes and quiet > 4:
        shapes = []
        print("page went quiet, letting clicks through", file=sys.stderr, flush=True)
    shape()
    return True


view.connect("notify::title", heard)
win.connect("destroy", Gtk.main_quit)
GLib.timeout_add(1000, guard)
GLib.timeout_add_seconds(max(1, int(float(os.environ.get("HOLO_MINUTES", "30")) * 60)), Gtk.main_quit)
# The content policy does not cover <link rel=preconnect>, so everything but the overlay's own server goes to a dead proxy.
webkit.webkit_web_view_get_website_data_manager.restype = webkit.webkit_network_proxy_settings_new.restype = ctypes.c_void_p
webkit.webkit_web_view_get_website_data_manager.argtypes = [ctypes.c_void_p]
webkit.webkit_network_proxy_settings_new.argtypes = [ctypes.c_char_p, ctypes.c_void_p]
webkit.webkit_website_data_manager_set_network_proxy_settings.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p]
webkit.webkit_website_data_manager_set_network_proxy_settings(
    webkit.webkit_web_view_get_website_data_manager(pointer), 2,
    webkit.webkit_network_proxy_settings_new(b"http://127.0.0.1:9", (ctypes.c_char_p * 2)(b"127.0.0.1", None)))
webkit.webkit_web_view_load_uri(pointer, os.environ["HOLO_URL"].encode())
win.add(view)
win.show_all()
print("up", flush=True)
Gtk.main()
