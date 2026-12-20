# Isolating the radio's TCP port

The MeshCore companion protocol over TCP has no authentication. The WiFi companion firmware answers the first client that connects, and every command is accepted: sending messages, changing the radio's frequency and name, and key management on builds that allow it. Anything that can open a connection to the radio's port (5000 by default) controls the radio. HopLight's own sign-in, roles and audit log only protect access through HopLight; they do not stop a device that connects to the radio directly.

Allow only the HopLight host to reach the radio. Serial (USB) radios are not affected.

The examples use documentation addresses: the radio is `192.0.2.10` on port `5000`, and the host that runs HopLight is `192.0.2.20`. Replace them with yours.

The radio cannot filter by address itself, so the rule belongs on a device between the radio and everything else: the router or firewall of the network the radio is on. Putting the radio on its own VLAN or WiFi network (a guest or IoT network) and routing only the HopLight host to it achieves the same.

## Linux router or firewall (nftables)

On the Linux machine that routes traffic to the radio's network:

```nft
table inet radio_guard {
  chain forward {
    type filter hook forward priority 0; policy accept;
    ip saddr 192.0.2.20 ip daddr 192.0.2.10 tcp dport 5000 accept
    ip daddr 192.0.2.10 tcp dport 5000 drop
  }
}
```

The same with iptables:

```sh
iptables -I FORWARD 1 -s 192.0.2.20 -d 192.0.2.10 -p tcp --dport 5000 -j ACCEPT
iptables -I FORWARD 2 -d 192.0.2.10 -p tcp --dport 5000 -j DROP
```

Traffic between two devices on the same switch or WiFi network does not pass through a router. If the radio shares a layer 2 segment with other devices, a rule on the router does not cover them: move the radio to its own segment, or enable client isolation on the access point.

## Docker

Docker rewrites a container's source address to the host's address before the packet leaves the host, so the radio sees the host, not the container. Two things follow:

- A rule on the network in front of the radio can only name the Docker host. Every container on that host is then allowed to reach the radio.
- To limit which containers may connect, filter on the host in the `DOCKER-USER` chain, which runs before the address rewrite. Give HopLight a network with a fixed subnet and address:

```yaml
services:
  hoplight:
    networks:
      hoplight:
        ipv4_address: 172.28.0.10
networks:
  hoplight:
    ipam:
      config:
        - subnet: 172.28.0.0/24
```

```sh
iptables -I DOCKER-USER 1 -s 172.28.0.10 -d 192.0.2.10 -p tcp --dport 5000 -j ACCEPT
iptables -I DOCKER-USER 2 -d 192.0.2.10 -p tcp --dport 5000 -j DROP
```

`DOCKER-USER` rules are not saved across reboots by Docker; use your distribution's firewall persistence.

## Kubernetes

A NetworkPolicy filters traffic to and from pods, and the radio is not a pod, so it cannot protect the radio on its own. Use it to keep other pods from reaching the radio, and keep the network rule in front of the radio from the previous sections.

This policy lets every pod in the `meshcore` namespace except HopLight use the network, but not reach the radio (it needs a CNI plugin that enforces NetworkPolicy). Adjust the namespace to yours:

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: block-radio-except-hoplight
  namespace: meshcore
spec:
  podSelector:
    matchExpressions:
      - {key: app.kubernetes.io/name, operator: NotIn, values: [hoplight]}
  policyTypes: [Egress]
  egress:
    - to:
        - ipBlock:
            cidr: 0.0.0.0/0
            except: [192.0.2.10/32]
```

Pods in other namespaces are not covered by a namespaced policy; create the same policy there, or use your CNI's cluster-wide policy.

Most CNI plugins rewrite a pod's source address to the node's address when it leaves the cluster, so the radio sees the node of the HopLight pod. The network rule in front of the radio must then allow that node address, for example `192.0.2.20` in the examples above, and HopLight should be pinned to that node (`nodeName` or a node selector), because it is the only address the rule trusts.
