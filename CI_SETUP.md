# CI/CD Setup

## Required GitLab CI/CD Variables

Set these in **GitLab → Settings → CI/CD → Variables** (mark each as **Protected** + **Masked**):

| Variable | Description | Example |
|---|---|---|
| `SSH_PRIVATE_KEY` | Private SSH key for the deploy user | `-----BEGIN OPENSSH PRIVATE KEY-----...` |
| `SSH_HOST` | Server hostname or IP | `192.168.1.100` or `myserver.com` |
| `SSH_USER` | SSH username on the server | `deploy` |
| `SSH_PORT` | SSH port on the server | `22` or `6969` |
| `DEPLOY_PATH` | Absolute path on the server where the app lives | `/srv/replydude` |

---

## How to set them via CLI

Install the GitLab CLI (`glab`) then:

```bash
glab variable set SSH_PRIVATE_KEY  --value "$(cat ~/.ssh/id_ed25519)"        --masked --protected
glab variable set SSH_HOST         --value "YOUR_SERVER_IP"                   --masked --protected
glab variable set SSH_USER         --value "deploy"                           --masked --protected
glab variable set DEPLOY_PATH      --value "/srv/replydude"                    --masked --protected
```

Or using the GitLab API directly:

```bash
PROJECT_ID="your_project_id"   # find in GitLab → Settings → General
TOKEN="your_personal_access_token"
URL="https://gitlab.com/api/v4/projects/${PROJECT_ID}/variables"

curl -sf -X POST "$URL" \
  -H "PRIVATE-TOKEN: $TOKEN" \
  -F "key=SSH_PRIVATE_KEY" \
  -F "value=$(cat ~/.ssh/id_ed25519)" \
  -F "masked=true" \
  -F "protected=true"

curl -sf -X POST "$URL" \
  -H "PRIVATE-TOKEN: $TOKEN" \
  -F "key=SSH_HOST" \
  -F "value=YOUR_SERVER_IP" \
  -F "masked=true" \
  -F "protected=true"

curl -sf -X POST "$URL" \
  -H "PRIVATE-TOKEN: $TOKEN" \
  -F "key=SSH_USER" \
  -F "value=deploy" \
  -F "masked=true" \
  -F "protected=true"

curl -sf -X POST "$URL" \
  -H "PRIVATE-TOKEN: $TOKEN" \
  -F "key=DEPLOY_PATH" \
  -F "value=/srv/replydude" \
  -F "masked=true" \
  -F "protected=true"
```

---

## Server prerequisites

On the deployment server, run once:

```bash
# Create deploy user (if not exists)
useradd -m -s /bin/bash deploy

# Add your public key to authorized_keys
mkdir -p /home/deploy/.ssh
echo "YOUR_PUBLIC_KEY" >> /home/deploy/.ssh/authorized_keys
chmod 700 /home/deploy/.ssh && chmod 600 /home/deploy/.ssh/authorized_keys

# Create app directory
mkdir -p /srv/replydude/backend
mkdir -p /srv/replydude/dist/admin
chown -R deploy:deploy /srv/replydude

# Install Node.js 20 + pm2
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt-get install -y nodejs
npm install -g pm2

# Auto-start pm2 on reboot
pm2 startup && pm2 save
```

---

## Pipeline behaviour

| Trigger | Jobs that run |
|---|---|
| Push to `master` | Build backend → Deploy backend, Build admin → Deploy admin |
| Push a git tag (e.g. `v1.2.3`) | Build electron Linux + Windows → Upload artifacts → Create GitLab release |
