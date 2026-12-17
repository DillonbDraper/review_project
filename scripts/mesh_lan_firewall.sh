#!/usr/bin/env bash
# Temporary NixOS IPv4 rules for this LAN test; no system configuration files changed.
set -euo pipefail
if [[ $# != 3 || ! "$1" =~ ^(open|close)$ || ! "$2" =~ ^[a-zA-Z0-9_.:-]+$ || ! "$3" =~ ^[0-9.]+/[0-9]+$ ]]; then
  echo 'Usage: sudo bash scripts/mesh_lan_firewall.sh open|close INTERFACE PRIVATE_SUBNET/CIDR' >&2
  exit 2
fi
case "$3" in
  10.*|192.168.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*) ;;
  *) echo 'A private home subnet is required.' >&2; exit 2 ;;
esac
prefix=${3##*/}
case "$3" in
  10.*) minimum=8 ;;
  192.168.*) minimum=16 ;;
  *) minimum=12 ;;
esac
(( 10#$prefix >= minimum && 10#$prefix <= 32 )) || { echo 'Subnet prefix would include non-private addresses.' >&2; exit 2; }
[[ $EUID == 0 ]] || { echo 'Run this helper with sudo in your terminal.' >&2; exit 1; }
iptables -w -n -L nixos-fw >/dev/null
common=(-i "$2" -s "$3" -m comment --comment review-project-3b-lan)
tcp=("${common[@]}" -p tcp -m multiport --dports 4001,4002 -j ACCEPT)
# Host may also be a participant. Permit the ephemeral UDP media sockets from LAN only.
udp=("${common[@]}" -p udp --dport 32768:65535 -j ACCEPT)
for protocol in tcp udp; do
  declare -n rule="$protocol"
  if [[ "$1" == open ]]; then
    iptables -w -C nixos-fw "${rule[@]}" 2>/dev/null || iptables -w -I nixos-fw 1 "${rule[@]}"
  else
    while iptables -w -C nixos-fw "${rule[@]}" 2>/dev/null; do iptables -w -D nixos-fw "${rule[@]}"; done
  fi
done
echo "LAN test rules $1: $2 / $3 (TCP 4001–4002, ephemeral UDP 32768–65535)."
echo 'Rules are temporary; a firewall reload or reboot removes them.'
