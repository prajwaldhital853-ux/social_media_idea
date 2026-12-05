#!/bin/sh
# Bring an empty Ubuntu box up to the point where docker compose can run the stack.
#
#   sh bootstrap.sh
#
# Run it as root, over SSH, before writing deploy/.env. It is idempotent except for
# the dist-upgrade, and every line of it is what actually built the current box on
# 2026-12-05: Docker CE from Docker's own repository, a 2 GB swap file, unattended
# security upgrades, and a firewall that opens three ports and nothing else.
#
# Read the firewall section before running this on a box whose SSH port is not 22.
# `ufw --force enable` installs the default-deny rule the moment it is called, so a
# session on a port that was not allowed is dropped mid-command and the way back in is
# the provider's console. That is the only irreversible thing in this file.
#
# Why Docker comes from Docker's repository rather than Ubuntu's: the archive package is
# called docker.io, ships an old engine, and installs no `docker compose` subcommand, so
# every command in DEPLOY.md would need a hyphen. The daemon.json below exists because
# the alternative is a container log that grows until the disk is full, which on a box
# that also holds the database is a total outage rather than a messy /var.
set -eux
export DEBIAN_FRONTEND=noninteractive
date -u
echo '=== apt update and security upgrades ==='
apt-get update -y
# The two Dpkg options keep a package's own config file in place of prompting over SSH,
# where a prompt nobody can see stops the run halfway through an upgrade.
apt-get -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold dist-upgrade -y
echo '=== docker ce ==='
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
. /etc/os-release
echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" > /etc/apt/sources.list.d/docker.list
apt-get update -y
# rsync and git because getting the code onto the box is part of bringing the box up.
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin rsync git curl ufw unattended-upgrades apt-transport-https
cat > /etc/docker/daemon.json <<'JSON'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "3" },
  "live-restore": true
}
JSON
systemctl enable --now docker
systemctl restart docker
docker --version
docker compose version
echo '=== swap ==='
# 4 GB of RAM runs four Daphne processes, a worker, beat, Redis at a cap and PostgreSQL
# with 1 GB of shared_buffers, and it is the memory overcommit killer that decides which
# one dies. The swap file is what makes that a slow request instead of a dead container,
# and swappiness stays at its default so ordinary work does not reach for it.
if [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
free -m | tail -2
echo '=== unattended upgrades ==='
systemctl enable --now unattended-upgrades
systemctl is-enabled unattended-upgrades
echo '=== firewall ==='
# Three ports. PostgreSQL and Redis are published by nothing: the compose file keeps
# every service on one internal bridge network and only nginx carries a host port, so
# there is no 5432 or 6379 here to allow, and a box that needed one would be a box that
# had stopped matching the file. 80 stays open because that is where Let's Encrypt
# answers and where the redirect to TLS lives.
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable
ufw status numbered
echo '=== done ==='
date -u
df -h / | tail -1
