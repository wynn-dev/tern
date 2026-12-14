#!/bin/sh
# Installs the linux-x64 tarball in dist/ the way a person would, piping
# install.sh to sh inside a clean Debian container that has no Node, then
# checks the florin it installed runs. Then, in a Debian container running
# systemd, installs it as a service beside a fake release feed with a newer
# version, and checks florin updates itself and restarts on it, and that
# `florin update` to a version that doesn't start goes back to the one before.
# Needs Docker; run scripts/package.sh linux-x64 first.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
[ -f "$root/dist/checksums.txt" ] || {
  echo "test-install: no dist/checksums.txt; run scripts/package.sh linux-x64 first" >&2
  exit 1
}
version=$(sed -n 's/^[0-9a-f]*  florin-\(.*\)-linux-x64\.tar\.gz$/\1/p' "$root/dist/checksums.txt")
[ -n "$version" ] || {
  echo "test-install: dist/checksums.txt has no linux-x64 tarball" >&2
  exit 1
}

docker run --rm \
  -v "$root/dist:/release:ro" \
  -v "$root/install.sh:/install.sh:ro" \
  debian:stable-slim sh -euc '
    apt-get update -qq
    apt-get install -y -qq --no-install-recommends curl ca-certificates >/dev/null
    if command -v node; then echo "the image has Node; the test needs one without" >&2; exit 1; fi

    useradd -m ana
    su ana -c "
      set -eu
      cd
      curl -fsSL file:///install.sh | FLORIN_DOWNLOAD_URL=file:///release sh
      export PATH=\$HOME/.local/bin:\$PATH
      florin version
      FLORIN_PORT=4699 florin start >start.log 2>&1 &
      pid=\$!
      for i in \$(seq 1 40); do
        curl -sf http://127.0.0.1:4699/api/session && break
        sleep 0.25
      done
      echo
      curl -sf http://127.0.0.1:4699/api/session >/dev/null || { cat start.log; exit 1; }
      kill \$pid

      # Without systemd, the service commands explain themselves.
      if florin service status 2>err.log; then echo \"florin service status should fail here\" >&2; exit 1; fi
      grep -q \"systemd\" err.log
      cat err.log

      # Running it again updates in place.
      curl -fsSL file:///install.sh | FLORIN_DOWNLOAD_URL=file:///release sh
      florin version
    "
  '
echo "install.sh installed a working florin in a clean container"

# ---------------------------------------------------------------------------
# Self-update, under systemd.

line=${version%.*}
patch=${version##*.}
newer="$line.$((patch + 1))"
broken="$line.$((patch + 2))"
work=$(mktemp -d "${TMPDIR:-/tmp}/florin-test-update.XXXXXX")
cid=""
cleanup() {
  [ -z "$cid" ] || docker rm -f "$cid" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

# A fake release: the real tarball under another version; a broken one's
# launcher fails at once, as a release that can't start would.
fake_release() { # <feed folder> <version> [broken]
  rm -rf "$work/unpack"
  mkdir -p "$work/unpack" "$work/$1"
  tar -xzf "$root/dist/florin-$version-linux-x64.tar.gz" -C "$work/unpack"
  dir="$work/unpack/florin-$2-linux-x64"
  mv "$work/unpack/florin-$version-linux-x64" "$dir"
  printf '%s\n' "$2" >"$dir/VERSION"
  if [ "${3:-}" = broken ]; then
    printf '#!/bin/sh\necho "florin %s is broken on purpose" >&2\nexit 1\n' "$2" >"$dir/bin/florin"
  fi
  tar -czf "$work/$1/florin-$2-linux-x64.tar.gz" -C "$work/unpack" "florin-$2-linux-x64"
  (cd "$work/$1" && sha256sum florin-*.tar.gz >checksums.txt)
}
fake_release newer "$newer"
fake_release broken "$broken" broken
rm -rf "$work/unpack"
# The feed server runs on the Node from the real tarball, outside florin.
mkdir "$work/node"
tar -xzf "$root/dist/florin-$version-linux-x64.tar.gz" -C "$work/node" --strip-components=3 \
  "florin-$version-linux-x64/node/bin/node"
cat >"$work/feed.cjs" <<'JS'
// Serves the files of /feed/live (a link to one fake release) over HTTP.
const { createServer } = require("node:http")
const { readFile } = require("node:fs")
const { basename, join } = require("node:path")
createServer((req, res) => {
  readFile(join("/feed/live", basename(new URL(req.url, "http://x").pathname)), (error, data) => {
    res.writeHead(error ? 404 : 200)
    res.end(error ? "" : data)
  })
}).listen(4790, "127.0.0.1")
JS

docker build -q -t florin-test-systemd - >/dev/null <<'DOCKERFILE'
FROM debian:stable-slim
RUN apt-get update -qq \
 && apt-get install -y -qq --no-install-recommends systemd systemd-sysv dbus dbus-user-session curl ca-certificates >/dev/null \
 && rm -rf /var/lib/apt/lists/* \
 && useradd -m ana
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
DOCKERFILE

cid=$(docker run -d --privileged --cgroupns=host \
  -v /sys/fs/cgroup:/sys/fs/cgroup:rw --tmpfs /run --tmpfs /run/lock \
  -v "$root/dist:/release:ro" -v "$root/install.sh:/install.sh:ro" -v "$work:/feeds:ro" \
  florin-test-systemd)
docker exec "$cid" sh -euc '
  # Wait for systemd to boot, then start ana'"'"'s user manager, as at login.
  for i in $(seq 1 120); do
    case $(systemctl is-system-running 2>/dev/null) in running | degraded) break ;; esac
    sleep 0.5
  done
  loginctl enable-linger ana
  for i in $(seq 1 60); do [ -S /run/user/1000/bus ] && break; sleep 0.5; done
  if command -v node; then echo "the image has Node; the test needs one without" >&2; exit 1; fi
  mkdir /feed
  ln -s /feeds/newer /feed/live
'
docker exec -d "$cid" /feeds/node/node /feeds/feed.cjs

as_ana() {
  docker exec -u ana -w /home/ana -e XDG_RUNTIME_DIR=/run/user/1000 \
    -e PATH=/home/ana/.local/bin:/usr/local/bin:/usr/bin:/bin "$cid" sh -euc "$1"
}

# Install the real release as a service whose feed already has a newer one:
# florin's daily check runs shortly after it starts and updates it.
as_ana "
  curl -fsSL file:///install.sh | FLORIN_DOWNLOAD_URL=file:///release sh >/dev/null
  FLORIN_PORT=4699 FLORIN_UPDATE_URL=http://127.0.0.1:4790 florin service install
  sha256sum .florin/config.json >config.sum
"
as_ana "
  # update.json records the result last, once the version before is gone.
  for i in \$(seq 1 120); do
    grep -q '\"outcome\": \"updated\"' .local/share/florin/update.json 2>/dev/null && break
    sleep 1
  done
  curl -sf http://127.0.0.1:4699/api/health | grep -q '\"$newer\"' || {
    echo 'florin did not update itself to $newer' >&2
    cat .local/share/florin/update.json >&2 || true
    journalctl --user --no-pager -n 40 >&2 || true
    exit 1
  }
  echo 'florin updated itself from $version to $newer and restarted'
  test \"\$(florin version)\" = $newer
  # The version before is gone once the new one answers; the data is untouched.
  test \"\$(ls .local/share/florin)\" = \"$newer
current
update.json\"
  sha256sum -c --quiet config.sum
  test -f .florin/florin.db
"

# A release that can't start: florin update tries it and goes back.
docker exec "$cid" ln -sfn /feeds/broken /feed/live
as_ana "
  if florin update >update.log 2>&1; then
    cat update.log; echo 'florin update to a broken release should fail' >&2; exit 1
  fi
  cat update.log
  grep -q 'went back to $newer' update.log
  curl -sf http://127.0.0.1:4699/api/health | grep -q '\"$newer\"'
  test \"\$(ls .local/share/florin)\" = \"$newer
current
update.json\"
  grep -q '\"failedVersion\": \"$broken\"' .local/share/florin/update.json
  sha256sum -c --quiet config.sum
"
echo "florin updated itself under systemd, and went back when an update didn't start"
