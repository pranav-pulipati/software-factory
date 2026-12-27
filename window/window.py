#!/usr/bin/python3
"""Factory in a window of its own, through which the desktop shows.

A browser always paints a ground behind a page, so a page in one can never be glass. This window paints none: the page
decides how much of the desktop is let through, and the compositor blurs it. It holds no logic of its own. When the
page asks for something only a window can do, it goes to an address that starts with factory-window:.

window.py <address of the control centre, with its token>   (read from standard input when the argument is "-")
"""
import os
import shutil
import subprocess
import sys
from pathlib import Path

from PySide6.QtCore import QEvent, Qt, QUrl, QTimer
from PySide6.QtGui import QColor, QDesktopServices, QGuiApplication
from PySide6.QtNetwork import QLocalServer, QLocalSocket
from PySide6.QtWebEngineCore import QWebEngineDownloadRequest, QWebEnginePage, QWebEngineProfile, QWebEngineScript, QWebEngineSettings
from PySide6.QtWebEngineWidgets import QWebEngineView
from PySide6.QtWidgets import QApplication, QMainWindow

CLASS = "software-factory"
address = sys.stdin.readline().strip() if sys.argv[1:] == ["-"] else (sys.argv[1:] or [""])[0]
home = QUrl(address)
if home.scheme() != "http" or home.host() != "127.0.0.1":
    sys.exit("window.py shows only a control centre on this machine")


def ours(url: QUrl) -> bool:
    return url.scheme() == "http" and url.host() == "127.0.0.1" and url.port() == home.port()


class Page(QWebEnginePage):
    def acceptNavigationRequest(self, url, kind, main):  # noqa: N802
        if url.scheme() == "factory-window":
            # Only the control centre itself may move or close the window, never a product shown inside it.
            if main and ours(self.url()):
                QTimer.singleShot(0, lambda: window.does(url.path()))
            return False
        if main and not ours(url):
            QDesktopServices.openUrl(url)
            return False
        return True

    def createWindow(self, _kind):  # noqa: N802
        # What wants a window of its own opens in the browser.
        away = QWebEnginePage(self.profile(), self)
        away.urlChanged.connect(lambda u: (QDesktopServices.openUrl(u) if u.scheme() in ("http", "https") else None, away.deleteLater()))
        return away


class Window(QMainWindow):
    def __init__(self):
        super().__init__()
        self.setWindowTitle("Factory")
        self.setWindowFlag(Qt.WindowType.FramelessWindowHint)
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground)
        self.resize(1440, 900)
        self.setMinimumSize(420, 480)
        store = Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local/share")) / "software-factory-window"
        store.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.profile = QWebEngineProfile("factory", self)
        self.profile.setPersistentStoragePath(str(store))
        self.profile.setCachePath(str(store / "cache"))
        self.profile.downloadRequested.connect(self.keep)
        # Said before the page draws anything, so that it never shows a ground of its own first.
        script = QWebEngineScript()
        script.setInjectionPoint(QWebEngineScript.InjectionPoint.DocumentCreation)
        script.setWorldId(QWebEngineScript.ScriptWorldId.MainWorld)
        script.setRunsOnSubFrames(False)
        script.setSourceCode("window.factoryWindow = true")
        self.profile.scripts().insert(script)
        self.view = QWebEngineView(self)
        self.sheet = Page(self.profile, self.view)
        self.sheet.setBackgroundColor(QColor(0, 0, 0, 0))
        self.view.setPage(self.sheet)
        self.view.settings().setAttribute(QWebEngineSettings.WebAttribute.JavascriptCanAccessClipboard, True)
        self.view.setContextMenuPolicy(Qt.ContextMenuPolicy.NoContextMenu)
        self.setCentralWidget(self.view)
        self.sheet.titleChanged.connect(self.setWindowTitle)
        self.sheet.load(home)

    def keep(self, d: QWebEngineDownloadRequest):
        d.accept()

    def does(self, what: str):
        if what == "close":
            self.close()
        elif what == "zoom":
            self.showNormal() if self.isMaximized() else self.showMaximized()
        elif what == "minimise":
            self.showMinimized()
        elif what == "move":
            self.windowHandle().startSystemMove()

    def changeEvent(self, e):  # noqa: N802
        super().changeEvent(e)
        if e.type() == QEvent.Type.ActivationChange and hasattr(self, "sheet"):
            self.sheet.runJavaScript(f"document.documentElement.classList.toggle('behind-others', {'false' if self.isActiveWindow() else 'true'})")


def blur():
    """Some setups of Hyprland blur no window unless asked. This asks for ours, of what really lies behind it, for as
    long as the desktop runs. Nothing is written to its configuration."""
    if not os.environ.get("HYPRLAND_INSTANCE_SIGNATURE") or not shutil.which("hyprctl"):
        return
    say = lambda *a: subprocess.run(["hyprctl", *a], capture_output=True, text=True, timeout=5, check=False).stdout.strip()
    if say("eval", f'hl.window_rule({{ match = {{ class = "^({CLASS})$" }}, no_blur = false, xray = false }})') != "ok":
        say("keyword", "windowrule", f"no_blur off, xray off, match:class ^({CLASS})$")


QGuiApplication.setDesktopFileName(CLASS)
app = QApplication([CLASS])
app.setApplicationName(CLASS)
name = f"{CLASS}-{os.getuid()}-{home.port()}"

# There is one window. Opening it again brings it to the place that was asked for.
there = QLocalSocket()
there.connectToServer(name)
if there.waitForConnected(300):
    there.write(address.encode())
    there.waitForBytesWritten(1000)
    sys.exit(0)
QLocalServer.removeServer(name)
door = QLocalServer()
door.setSocketOptions(QLocalServer.SocketOption.UserAccessOption)
door.listen(name)

window = Window()


def asked():
    s = door.nextPendingConnection()

    def read():
        u = QUrl(bytes(s.readAll().data()).decode(errors="replace"))
        if ours(u):
            window.sheet.load(u)
            window.show()
            window.activateWindow()

    s.readyRead.connect(read)
    if s.bytesAvailable():
        read()


door.newConnection.connect(asked)
blur()
window.show()
sys.exit(app.exec())
