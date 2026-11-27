#!/bin/bash
# Starts: virtual display -> window manager -> VNC (localhost only) + noVNC web viewer on :6080 -> Chromium with the DevTools port on 127.0.0.1:9222.
# The scrapers share this container's network namespace (compose: network_mode: service:chrome), so they reach DevTools at 127.0.0.1:9222; nothing about DevTools is published.
set -e
export DISPLAY=:99
rm -f /tmp/.X99-lock /tmp/.X11-unix/X99          # a stale lock from a previous run of this container makes Xvfb refuse to start
Xvfb :99 -screen 0 "${SCREEN}" -nolisten tcp &
for i in $(seq 1 50); do xdpyinfo -display :99 >/dev/null 2>&1 && break || sleep 0.2; done
openbox >/dev/null 2>&1 &
x11vnc -display :99 -forever -shared -rfbport 5900 -localhost ${VNC_PASSWORD:+-passwd "$VNC_PASSWORD"} ${VNC_PASSWORD:--nopw} -quiet >/dev/null 2>&1 &
websockify --web=/usr/share/novnc 6080 127.0.0.1:5900 >/dev/null 2>&1 &
rm -f /profile/SingletonLock /profile/SingletonCookie /profile/SingletonSocket          # a previous container's stale lock
exec chromium \
  --no-sandbox --disable-dev-shm-usage --disable-gpu \
  --remote-debugging-port=9222 \
  --user-data-dir=/profile \
  --window-size=1440,900 --lang=en-IN \
  --no-first-run --no-default-browser-check --disable-features=Translate,InfiniteSessionRestore \
  --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows \
  about:blank
