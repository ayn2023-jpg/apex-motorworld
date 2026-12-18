"""App-drawn title bar with Windows-native move and resize hit testing."""

import ctypes
from ctypes import wintypes
import logging
import sys

import glfw
from PIL import Image

from engine.paths import ROOT

APP_ID = "GrandTouring11.Windows"
HEIGHT = 34
BUTTON_WIDTH = 44
LOG = logging.getLogger(__name__)


def set_identity():
    if sys.platform == "win32":
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_ID)


class WindowChrome:
    def __init__(self, canvas):
        self.window = canvas._window
        self.enabled = False
        try:
            with Image.open(ROOT/"site"/"grand-touring.ico") as source:
                icon = source.convert("RGBA")
                glfw.set_window_icon(self.window,3,[icon.resize((n,n),Image.Resampling.LANCZOS) for n in (16,32,48)])
            glfw.set_window_size_limits(self.window,760,510,glfw.DONT_CARE,glfw.DONT_CARE)
            if sys.platform == "win32":
                self._install_frame()
        except (AttributeError,OSError,ValueError):
            LOG.warning("Custom window frame could not be initialized",exc_info=True)

    def _install_frame(self):
        hwnd = glfw.get_win32_window(self.window)
        common = ctypes.windll.comctl32
        user = ctypes.windll.user32
        pointer = ctypes.c_size_t
        result = ctypes.c_ssize_t
        callback = ctypes.WINFUNCTYPE(result,wintypes.HWND,wintypes.UINT,pointer,result,pointer,pointer)
        common.SetWindowSubclass.argtypes = (wintypes.HWND,callback,pointer,pointer)
        common.SetWindowSubclass.restype = wintypes.BOOL
        common.DefSubclassProc.argtypes = (wintypes.HWND,wintypes.UINT,pointer,result)
        common.DefSubclassProc.restype = result
        user.ScreenToClient.argtypes = (wintypes.HWND,ctypes.POINTER(wintypes.POINT))
        user.GetClientRect.argtypes = (wintypes.HWND,ctypes.POINTER(wintypes.RECT))

        @callback
        def hit_test(window,msg,wparam,lparam,_subclass,_ref):
            if msg==0x84 and not glfw.get_window_monitor(self.window):
                point = wintypes.POINT(ctypes.c_short(lparam & 65535).value,
                                       ctypes.c_short((lparam >> 16) & 65535).value)
                rect = wintypes.RECT()
                if user.ScreenToClient(window,ctypes.byref(point)) and user.GetClientRect(window,ctypes.byref(rect)):
                    ratio = rect.right/max(1,glfw.get_window_size(self.window)[0])
                    edge = max(4,round(6*ratio))
                    if not glfw.get_window_attrib(self.window,glfw.MAXIMIZED):
                        horizontal = -1 if point.x<edge else 1 if point.x>=rect.right-edge else 0
                        vertical = -1 if point.y<edge else 1 if point.y>=rect.bottom-edge else 0
                        if horizontal or vertical:
                            return {(-1,-1):13,(0,-1):12,(1,-1):14,(-1,0):10,(1,0):11,
                                    (-1,1):16,(0,1):15,(1,1):17}[horizontal,vertical]
                    if point.y<HEIGHT*ratio and point.x<rect.right-(3*BUTTON_WIDTH+14)*ratio:
                        return 2
                    return 1
            return common.DefSubclassProc(window,msg,wparam,lparam)

        self.callback = hit_test
        if common.SetWindowSubclass(hwnd,hit_test,1,0):
            glfw.set_window_attrib(self.window,glfw.DECORATED,glfw.FALSE)
            self.enabled = True

    def minimize(self):
        glfw.iconify_window(self.window)

    def maximize(self):
        if glfw.get_window_attrib(self.window,glfw.MAXIMIZED):
            glfw.restore_window(self.window)
        else:
            glfw.maximize_window(self.window)
