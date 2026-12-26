#!/bin/sh
# ติดตั้ง age ในเครื่องของ GitHub Actions โดยล็อกรุ่นและตรวจ checksum
set -eu
VERSION=v1.3.2
SHA256=cbe24006683f8eb669266162894b9a522a1af52f2665fbc63a4bb032ed26ac10

dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
curl --fail --silent --show-error --location --retry 3 --output "$dir/age.tar.gz" \
  "https://github.com/FiloSottile/age/releases/download/$VERSION/age-$VERSION-linux-amd64.tar.gz"
echo "$SHA256  $dir/age.tar.gz" | sha256sum --check --quiet
tar -xzf "$dir/age.tar.gz" -C "$dir"
sudo install "$dir/age/age" "$dir/age/age-keygen" /usr/local/bin/
