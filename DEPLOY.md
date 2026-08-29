# Deploying WeighIn on your Docker VM

Target setup: a Linux Docker host, reached from the internet through a Cloudflare
Tunnel at `https://weighin.example.com`. No ports opened on your router, no home
IP exposed, and WeighIn kept off the network your other containers live on.

Swap `example.com` for your own domain as you go.

---

## The shape of it

```
  friend's browser
        |
        v
   Cloudflare  (HTTPS ends here, DDoS filtering)
        |
        |  outbound-only connection, nothing opened on your router
        v
  cloudflared container  ──►  weighin container  ──►  weighin-data volume
        \______________ private "weighin" bridge network ______________/
```

Only `cloudflared` can reach WeighIn. Nothing else on your Docker host can, and
neither can anything on your LAN.

---

## 1. Copy the app onto the VM

Everything it needs is in this folder. There is no registry involved — the image
is built on the VM from these files, and with zero npm dependencies that takes
seconds.

Copy the folder across from your machine:

```bash
rsync -av --exclude data/ ./WeighIn/ user@dockervm:~/weighin/
```

`--exclude data/` leaves your local database behind; see the section below if you
want to bring the existing group with you. Then on the VM:

```bash
cd ~/weighin
```

If you later put this in git, `git clone` works just as well — the deploy step is
the same either way.

## 2. Start it

```bash
docker compose up -d --build
```

Check it came up:

```bash
docker compose logs -f weighin
```

You should see the startup banner. Confirm it answers locally:

```bash
curl -s localhost:8080/api/bootstrap
```

That returns a small JSON blob. It is published on `127.0.0.1` only, so this
works on the VM and from nowhere else.

### Carrying over data from a local run

If you already set the group up while running it on your desktop, copy that
database in rather than starting over. With the stack up once so the volume
exists:

```bash
docker compose stop weighin
docker run --rm -v weighin_weighin-data:/data -v "$PWD/data:/src" alpine \
  sh -c "cp /src/weighin.db* /data/ && chown -R 1000:1000 /data"
docker compose start weighin
```

Skip this to start clean — the setup screen reappears whenever the database is
empty.

## 3. Put the domain on Cloudflare

`example.com` needs to be a zone in your Cloudflare account — the free plan is
fine. Either move the nameservers to Cloudflare (simplest), or use the partial
CNAME setup if you would rather leave DNS where it is.

## 4. Create the tunnel

Do this in the browser — it avoids config files and credential JSON entirely.

In the Cloudflare dashboard: **Zero Trust → Networks → Tunnels → Create a
tunnel**, choose **Cloudflared**, name it `weighin`.

Cloudflare shows you an install command containing a long token. **Copy the
token.**

Then, still in the dashboard, add a **Public Hostname** to the tunnel:

| Field | Value |
|---|---|
| Subdomain | `weighin` |
| Domain | `example.com` |
| Type | `HTTP` |
| URL | `weighin:8080` |

`weighin:8080` is the container name and port — cloudflared reaches it over the
private Docker network, so this stays internal. The DNS record is created for you.

## 5. Run cloudflared beside it

Rather than the install command Cloudflare gives you, run it as a container on
WeighIn's own network:

```bash
docker run -d --name cloudflared --restart unless-stopped \
  --network weighin_weighin \
  cloudflare/cloudflared:latest tunnel --no-autoupdate run --token PASTE-TOKEN-HERE
```

> The network is named `weighin_weighin` — Docker Compose prefixes the network
> name with the project directory. Confirm yours with `docker network ls`.

Now visit **https://weighin.example.com**. You should get the setup screen.

Both containers have `restart: unless-stopped`, so they come back on their own
after a reboot or power cut.

---

## If you would rather route through Nginx Proxy Manager

Reasonable if you want all your services listed in one place.

Attach NPM to WeighIn's network so the isolation still holds — do **not** move
WeighIn onto NPM's network, which would put it back beside your other containers:

```bash
docker network connect weighin_weighin <npm-container-name>
```

Then add a proxy host in NPM forwarding `weighin.example.com` to `weighin`
port `8080`, and point the tunnel's public hostname at NPM instead.

This adds a hop for no functional gain, so use it only if the single-pane-of-glass
is worth it to you.

---

## What the container setup is doing for you

`docker-compose.yml` is deliberately locked down, because this is public-facing
code sharing a host with Vaultwarden:

- **Its own bridge network** — cannot reach your other containers
- **Read-only root filesystem** — a compromise cannot rewrite the app's own code
- **All Linux capabilities dropped**, `no-new-privileges`
- **Runs as the non-root `node` user**
- **Memory and PID limits**, so nothing can starve the host
- **Published on loopback only**

The app helps here too: **zero npm dependencies**, so there is no third-party
supply chain to compromise, and nothing to patch but the Node base image.

## Flags in use

The container runs with `--trust-proxy`, which is correct behind a tunnel: it
makes the failed-password throttle count each visitor separately instead of
lumping the whole group into one bucket. It is safe here because only cloudflared
can reach the container. **Never enable it on a directly-exposed server** — the
header it reads is trivially forged.

The session cookie picks up `Secure` automatically once traffic arrives over
HTTPS, so there is nothing to configure.

---

## While you are still iterating

Before you invite anyone, treat the deployment as a dress rehearsal: the data is
disposable, so mistakes cost nothing. Develop on your own machine, where the app
runs with no Docker at all:

```bash
node server.js
```

When you have something worth looking at on the real URL, push and rebuild:

```bash
rsync -av --exclude data/ ./WeighIn/ user@dockervm:/opt/stacks/weighin/
```

then on the VM:

```bash
cd /opt/stacks/weighin && docker compose up -d --build
```

**Starting over with a clean database** — do this once more just before you
invite people, so your friends join a group with no test data in it:

```bash
docker compose down
docker volume rm weighin_weighin-data
docker compose up -d --build
```

That drops you back to the setup screen, where you enter the real group name,
dates, goal and password. Do it *before* sharing the link, never after — wiping
the volume deletes everyone's history.

## Backups

Everything is in the `weighin-data` volume.

```bash
docker run --rm -v weighin_weighin-data:/data -v "$PWD:/backup" alpine \
  tar czf /backup/weighin-$(date +%F).tar.gz -C /data .
```

Worth a weekly cron job. To restore, stop the stack and untar back into the
volume.

## Updating

Re-copy the changed files and rebuild:

```bash
rsync -av --exclude data/ ./WeighIn/ user@dockervm:~/weighin/
```

then on the VM:

```bash
docker compose up -d --build
```

The rebuild is near-instant — there are no dependencies to reinstall. Your data
is on a volume, not in the image, so it is untouched by a rebuild.

Sessions live in the database, not in memory, so **nobody gets signed out** by a
restart or a rebuild.

## Things that will bite you

- **Don't change the hostname after onboarding people.** Sessions are cookies and
  cookies are tied to an origin — a new URL signs everyone out.
- **The VM has to stay up.** Power or internet at your house is now the site's
  uptime. Fine for a weekly weigh-in; if it ever stops being fine, the same
  compose file runs unchanged on a $5 VPS.
- **Check the network name.** `weighin_weighin` depends on the directory you
  cloned into. If you renamed it, `docker network ls` will tell you.
- **`SQLITE_CANTOPEN` or a permissions error on first run** means the data volume
  ended up owned by root instead of the container's `node` user — most likely
  because an empty volume existed before the first build. Fix it once:

  ```bash
  docker compose down
  docker run --rm -v weighin_weighin-data:/data alpine chown -R 1000:1000 /data
  docker compose up -d
  ```
