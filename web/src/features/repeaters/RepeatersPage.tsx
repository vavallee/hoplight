// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { KeyRound, RadioTower, Search, Settings2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { api } from "../../api/client";
import { useAllContacts, useRadio } from "../../api/hooks";
import { qk } from "../../api/queryKeys";
import type { Contact, NodeActivity } from "../../api/types";
import { useCan } from "../../auth/AuthContext";
import { missingPermissionText } from "../../auth/permissions";
import { Badge, NodeTypeBadge } from "../../components/Badge";
import { Card } from "../../components/Card";
import { EmptyState } from "../../components/EmptyState";
import { ErrorBox } from "../../components/ErrorBox";
import { Input, Segmented } from "../../components/Field";
import { PageHeader } from "../../components/PageHeader";
import { RelativeTime } from "../../components/RelativeTime";
import { RssiPill, SnrPill } from "../../components/SignalPill";
import { LoadingBlock } from "../../components/Spinner";
import {
  compareValues,
  nextSort,
  SortTh,
  Table,
  TableContainer,
  TBody,
  Td,
  Th,
  THead,
  Tr,
  type SortDir,
} from "../../components/Table";
import { isRelay, manageHref } from "../../lib/nodes";
import { FavoriteToggle } from "../nodes/FavoriteToggle";

type SortKey =
  "favorite" | "name" | "last_seen" | "hops" | "snr" | "rssi" | "relayed";

type Row = { c: Contact; relayed: number | null };

function sortValue(r: Row, k: SortKey): unknown {
  switch (k) {
    case "favorite":
      return r.c.favorite;
    case "name":
      return r.c.name || null;
    case "last_seen":
      return r.c.last_seen || null;
    case "hops":
      return r.c.last_hops;
    case "snr":
      return r.c.last_snr;
    case "rssi":
      return r.c.last_rssi;
    case "relayed":
      return r.relayed;
  }
}

export default function RepeatersPage() {
  const navigate = useNavigate();
  const can = useCan();
  const canAdmin = can("repeater:admin");
  const radio = useRadio();
  const myName = radio.data?.state?.self?.name;
  const { data, isLoading, error } = useAllContacts();
  const activity = useQuery({
    queryKey: qk.repeaterActivity("24h"),
    queryFn: () => api.repeaterActivity("24h"),
    refetchInterval: 60_000,
  });
  const [q, setQ] = useState("");
  const [type, setType] = useState(0);
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({
    key: "last_seen",
    dir: "desc",
  });

  const rows = useMemo(() => {
    const byKey = new Map<string, NodeActivity>();
    for (const a of activity.data ?? []) if (a.key) byKey.set(a.key, a);
    const needle = q.trim().toLowerCase();
    const list: Row[] = (data ?? [])
      .filter((c) => isRelay(c.type) && (!type || c.type === type))
      .filter(
        (c) =>
          !needle ||
          c.name.toLowerCase().includes(needle) ||
          c.public_key.startsWith(needle),
      )
      .map((c) => ({
        c,
        relayed: byKey.get(c.public_key)?.relayed_24h ?? null,
      }));
    const dir = sort.dir === "asc" ? 1 : -1;
    return list.sort((a, b) => {
      const av = sortValue(a, sort.key);
      const bv = sortValue(b, sort.key);
      if (av === null || av === undefined)
        return bv === null || bv === undefined ? 0 : 1;
      if (bv === null || bv === undefined) return -1;
      return compareValues(av, bv) * dir;
    });
  }, [data, activity.data, q, type, sort]);

  const counts = useMemo(() => {
    let r = 0;
    let m = 0;
    for (const c of data ?? []) {
      if (c.type === 2) r++;
      if (c.type === 3) m++;
    }
    return { r, m };
  }, [data]);

  const onSort = (k: SortKey) =>
    setSort((s) =>
      nextSort(s, k, k === "name" || k === "hops" ? "asc" : "desc"),
    );
  const sortProps = { sort, onSort };
  const at = myName ? `at ${myName}` : "at my radio";

  return (
    <div className="space-y-4">
      <PageHeader
        title="Repeaters"
        subtitle={
          canAdmin
            ? "Repeaters and room servers. Open one to log in, read its status and neighbours, and run commands on it over the mesh."
            : `Repeaters and room servers. ${missingPermissionText("repeater:admin")}`
        }
      />
      <Card flush>
        <div className="flex flex-wrap items-center gap-3 border-b border-zinc-800 px-3 py-2">
          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute top-2 left-2 h-4 w-4 text-zinc-500"
              aria-hidden="true"
            />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search name or key prefix"
              aria-label="Search repeaters"
              className="pl-8"
            />
          </div>
          <Segmented
            label="Type"
            value={type}
            onChange={setType}
            options={[
              { value: 0, label: `All ${counts.r + counts.m}` },
              { value: 2, label: `Repeaters ${counts.r}` },
              { value: 3, label: `Room servers ${counts.m}` },
            ]}
          />
          <p className="text-xs text-zinc-500">
            Signal columns: how {myName ?? "my radio"} last heard each one
            directly or through the mesh.
          </p>
        </div>
        {isLoading ? (
          <LoadingBlock label="Loading repeaters…" />
        ) : error ? (
          <div className="p-4">
            <ErrorBox error={error} title="Could not load repeaters" />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<RadioTower className="h-8 w-8" />}
            title={
              counts.r + counts.m ? "No repeater matches" : "No repeaters yet"
            }
            hint={
              counts.r + counts.m
                ? "Clear the search."
                : "Repeaters appear here once their adverts are heard."
            }
          />
        ) : (
          <TableContainer
            maxHeight="calc(100dvh - 15rem)"
            label="Repeaters table"
          >
            <Table>
              <THead>
                <tr>
                  <Th className="w-8">
                    <span className="sr-only">Favourite</span>
                  </Th>
                  <SortTh sortKey="name" {...sortProps}>
                    Name
                  </SortTh>
                  <SortTh sortKey="last_seen" {...sortProps}>
                    Last heard
                  </SortTh>
                  <SortTh sortKey="hops" {...sortProps} className="text-right">
                    Hops
                  </SortTh>
                  <SortTh sortKey="snr" {...sortProps}>
                    <span title={`Signal-to-noise ratio ${at}`}>SNR</span>
                  </SortTh>
                  <SortTh
                    sortKey="rssi"
                    {...sortProps}
                    className="hidden lg:table-cell"
                  >
                    <span title={`Received signal strength ${at}`}>RSSI</span>
                  </SortTh>
                  <SortTh
                    sortKey="relayed"
                    {...sortProps}
                    className="hidden text-right md:table-cell"
                  >
                    <span title="Packets heard that this node relayed, last 24 hours">
                      Relayed 24h
                    </span>
                  </SortTh>
                  <Th className="hidden sm:table-cell">Login</Th>
                  <Th>
                    <span className="sr-only">Actions</span>
                  </Th>
                </tr>
              </THead>
              <TBody>
                {rows.map(({ c, relayed }) => (
                  <Tr
                    key={c.public_key}
                    onClick={() => navigate(manageHref(c.public_key))}
                    aria-label={`Manage ${c.name || c.public_key.slice(0, 12)}`}
                  >
                    <Td className="w-8 px-1">
                      <FavoriteToggle contact={c} />
                    </Td>
                    <Td className="max-w-72">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={clsx(
                            "truncate font-medium",
                            c.blocked
                              ? "text-zinc-500 line-through"
                              : "text-zinc-100",
                          )}
                        >
                          {c.name || "(unnamed)"}
                        </span>
                        {c.type === 3 && <NodeTypeBadge type={c.type} />}
                        {c.blocked && <Badge tone="red">blocked</Badge>}
                      </span>
                    </Td>
                    <Td className="text-xs whitespace-nowrap text-zinc-300">
                      <RelativeTime secs={c.last_seen} />
                    </Td>
                    <Td className="text-right font-mono text-xs tabular-nums">
                      {c.last_hops ?? "—"}
                    </Td>
                    <Td>
                      <SnrPill snr={c.last_snr} />
                    </Td>
                    <Td className="hidden lg:table-cell">
                      <RssiPill rssi={c.last_rssi} />
                    </Td>
                    <Td className="hidden text-right font-mono text-xs tabular-nums md:table-cell">
                      {relayed ?? "—"}
                    </Td>
                    <Td className="hidden sm:table-cell">
                      {c.has_saved_password ? (
                        <span
                          className="inline-flex items-center gap-1 text-xs text-zinc-300"
                          title="An admin password is saved in HopLight"
                        >
                          <KeyRound
                            className="h-3.5 w-3.5 text-emerald-400"
                            aria-hidden="true"
                          />{" "}
                          saved
                        </span>
                      ) : (
                        <span className="text-xs text-zinc-500">—</span>
                      )}
                    </Td>
                    <Td className="text-right">
                      <Link
                        to={manageHref(c.public_key)}
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex h-7 items-center gap-1 rounded-md bg-zinc-800 px-2.5 text-xs font-medium text-zinc-100 ring-1 ring-zinc-700 ring-inset hover:bg-zinc-700"
                      >
                        <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />{" "}
                        Manage
                      </Link>
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </TableContainer>
        )}
      </Card>
    </div>
  );
}
