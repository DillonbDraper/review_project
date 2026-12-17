#!/usr/bin/env bash
# Temporary, tagged home-LAN rules. Does not change NixOS configuration or router NAT.
set -euo pipefail
if [[ $# != 3 || ! "$1" =~ ^(open|close)$ || ! "$2" =~ ^[a-zA-Z0-9_.:-]+$ || ! "$3" =~ ^[0-9.]+/[0-9]+$ ]]; then
  echo 'Usage: sudo bash scripts/turn_lan_firewall.sh open|close INTERFACE PRIVATE_SUBNET/CIDR' >&2
  exit 2
fi
case "$3" in
  10.*) minimum=8 ;;
  192.168.*) minimum=16 ;;
  172.1[6-9].*|172.2[0-9].*|172.3[01].*) minimum=12 ;;
  *) echo 'A private home subnet is required.' >&2; exit 2 ;;
esac
prefix=${3##*/}
(( 10#$prefix >= minimum && 10#$prefix <= 32 )) || { echo 'Subnet includes non-private addresses.' >&2; exit 2; }
[[ $EUID == 0 ]] || { echo 'Run this helper with sudo in your terminal.' >&2; exit 1; }
iptables -w -n -L nixos-fw >/dev/null
common=(-i "$2" -s "$3" -m comment --comment review-project-turn-lan)
tcp=("${common[@]}" -p tcp -m multiport --dports 3478,5349 -j ACCEPT)
udp=("${common[@]}" -p udp --dport 3478 -j ACCEPT)
relay=("${common[@]}" -p udp --dport 49160:49259 -j ACCEPT)
for kind in tcp udp relay; do
  declare -n rule="$kind"
  if [[ "$1" == open ]]; then
    iptables -w -C nixos-fw "${rule[@]}" 2>/dev/null || iptables -w -I nixos-fw 1 "${rule[@]}"
  else
    while iptables -w -C nixos-fw "${rule[@]}" 2>/dev/null; do iptables -w -D nixos-fw "${rule[@]}"; done
  fi
done
echo "TURN LAN rules $1: $2 / $3 (TCP 3478,5349; UDP 3478,49160–49259)."
echo 'Rules disappear on firewall reload/reboot. SSH remains localhost only.'
