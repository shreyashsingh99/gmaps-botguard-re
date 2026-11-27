# Real Chromium (not headless) on a virtual display, with the DevTools port for the scrapers and a browser view (noVNC) for the few things only a human can do
# (sign-ins, CAPTCHAs). Multi-arch: works on Intel and Apple-silicon Docker.
FROM debian:bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
      chromium xvfb x11vnc novnc websockify openbox \
      fonts-liberation fonts-noto-color-emoji fonts-noto-core dbus-x11 curl ca-certificates tini procps \
    && rm -rf /var/lib/apt/lists/* \
    && useradd -m -u 1000 chrome \
    && mkdir -p /profile /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix && chown chrome:chrome /profile

COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
USER chrome
ENV DISPLAY=:99 SCREEN=1440x900x24 LANG=en_IN.UTF-8
VOLUME ["/profile"]
EXPOSE 6080
HEALTHCHECK --interval=5s --timeout=3s --start-period=20s --retries=12 CMD curl -sf http://127.0.0.1:9222/json/version >/dev/null || exit 1
ENTRYPOINT ["/usr/bin/tini", "--", "/entrypoint.sh"]
