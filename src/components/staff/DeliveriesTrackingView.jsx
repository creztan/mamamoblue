import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Calendar, Check, CheckCircle2, Compass, Edit2, Link2, MapPin, Package, Plus, Printer, Route, Truck, XCircle } from "lucide-react";
import { apiFetch, formatCurrency, formatDateTime } from "../../lib/api";
import { formatDistance, optimizeDeliveryRoute } from "../../lib/routeOptimizer";
import { LocationMap } from "../common/LocationMap";

const VEHICLE_PRESETS = [
  "Tricycle",
  "Motorcycle",
  "Multicab",
  "Pickup Truck",
  "Delivery Van",
  "Pushcart / E-Bike"
];

const DeliveriesTrackingView = ({
  onOpenDeliveryReference
}) => {
  const [deliveries, setDeliveries] = useState([]);
  const [station, setStation] = useState(null);
  const [unscheduledOrders, setUnscheduledOrders] = useState([]);
  const [roster, setRoster] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [statusFilter, setStatusFilter] = useState("All");
  const [routeDriverFilter, setRouteDriverFilter] = useState("All");
  const [routePlan, setRoutePlan] = useState(null);
  const [optimizingRoute, setOptimizingRoute] = useState(false);
  const [showRoutePlanner, setShowRoutePlanner] = useState(true);
  const [selectedRoutePinId, setSelectedRoutePinId] = useState(null);
  const [assigningUnassigned, setAssigningUnassigned] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [orderId, setOrderId] = useState("");
  const [personnel, setPersonnel] = useState("");
  const [customPersonnelMode, setCustomPersonnelMode] = useState(false);
  const [schedule, setSchedule] = useState(
    new Date(Date.now() + 3600 * 1e3).toISOString().slice(0, 16)
  );
  const [notes, setNotes] = useState("");
  const [createOverloadWarning, setCreateOverloadWarning] = useState(null);
  const [reschedTarget, setReschedTarget] = useState(null);
  const [reschedPersonnel, setReschedPersonnel] = useState("");
  const [customReschedMode, setCustomReschedMode] = useState(false);
  const [reschedTime, setReschedTime] = useState("");
  const [reschedNotes, setReschedNotes] = useState("");
  const [reschedOverloadWarning, setReschedOverloadWarning] = useState(null);
  const [capEditDriver, setCapEditDriver] = useState(null);
  const [capVehicleType, setCapVehicleType] = useState("Tricycle");
  const [capCustomVehicle, setCapCustomVehicle] = useState(false);
  const [capMinLoad, setCapMinLoad] = useState("1");
  const [capMaxLoad, setCapMaxLoad] = useState("10");
  const [savingCapacity, setSavingCapacity] = useState(false);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelReason, setCancelReason] = useState("");
  const [collectOrder, setCollectOrder] = useState(null);
  const [collectAmount, setCollectAmount] = useState("");
  const [collectMethod, setCollectMethod] = useState("Cash");
  const [copiedToken, setCopiedToken] = useState(null);
  const copyShareLink = async (d) => {
    const shareUrl = `${window.location.origin}/#delivery-reference/${encodeURIComponent(d.share_token)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedToken(d.share_token);
      setSuccess(`Copied view-only map reference link for ${d.delivery_no} (${d.assigned_personnel}).`);
      setTimeout(() => setCopiedToken((curr) => curr === d.share_token ? null : curr), 2500);
    } catch {
      setSuccess(`Shareable delivery reference link: ${shareUrl}`);
    }
  };
  const loadAll = async () => {
    const [delRes, ordRes, stRes] = await Promise.all([
      apiFetch("/api/deliveries"),
      apiFetch("/api/orders"),
      apiFetch("/api/station")
    ]);
    const loadedDrivers = Array.isArray(delRes.drivers) ? delRes.drivers : [];
    const loadedRoster = Array.isArray(delRes.personnelRoster) ? delRes.personnelRoster : [];
    setDeliveries(delRes.deliveries);
    setStation(stRes.station || null);
    setDrivers(loadedDrivers);
    setRoster(loadedRoster);
    if (!personnel) {
      const preferredDriver = loadedDrivers.find((drv) => drv.availability === "Available") || loadedDrivers[0];
      if (preferredDriver) {
        setPersonnel(preferredDriver.name);
      } else if (loadedRoster.length > 0) {
        setPersonnel(loadedRoster[0]);
      }
    }
    const activeDeliveryOrderIds = new Set(
      delRes.deliveries.filter((d) => d.status !== "Cancelled").map((d) => d.order_id)
    );
    const eligible = ordRes.orders.filter(
      (o) => o.order_type === "Delivery" && o.status !== "Cancelled" && !activeDeliveryOrderIds.has(o.id)
    );
    setUnscheduledOrders(eligible);
    if (eligible.length > 0 && !orderId) {
      setOrderId(String(eligible[0].id));
    }
  };
  useEffect(() => {
    loadAll();
  }, []);

  const openDeliveries = useMemo(
    () =>
      deliveries.filter(
        (d) =>
          ["Pending", "Preparing", "Out for Delivery"].includes(d.status) &&
          Number.isFinite(Number(d.lat)) &&
          Number.isFinite(Number(d.lng))
      ),
    [deliveries]
  );

  const scopedRouteStops = useMemo(() => {
    if (routeDriverFilter === "__unassigned__") {
      return openDeliveries.filter(
        (d) => !d.assigned_personnel || String(d.assigned_personnel).toLowerCase() === "unassigned"
      );
    }
    if (routeDriverFilter !== "All") {
      return openDeliveries.filter(
        (d) => String(d.assigned_personnel || "").toLowerCase() === routeDriverFilter.toLowerCase()
      );
    }
    return openDeliveries;
  }, [openDeliveries, routeDriverFilter]);

  useEffect(() => {
    let cancelled = false;
    if (!station || scopedRouteStops.length === 0) {
      setRoutePlan(null);
      return;
    }
    const localPlan = optimizeDeliveryRoute({ origin: station, stops: scopedRouteStops });
    setRoutePlan(localPlan);
    setOptimizingRoute(true);
    apiFetch("/api/deliveries/optimize-route", {
      method: "POST",
      body: JSON.stringify({
        assignedPersonnel: routeDriverFilter
      })
    })
      .then((res) => {
        if (!cancelled && res && Array.isArray(res.optimizedStops)) {
          setRoutePlan(res);
        }
      })
      .catch(() => {
        // Keep local 2-opt plan gracefully
      })
      .finally(() => {
        if (!cancelled) setOptimizingRoute(false);
      });
    return () => {
      cancelled = true;
    };
  }, [station, scopedRouteStops, routeDriverFilter]);

  const stopMetaById = useMemo(() => {
    const map = new Map();
    if (routePlan?.optimizedStops) {
      routePlan.optimizedStops.forEach((s) => map.set(String(s.id), s));
    }
    return map;
  }, [routePlan]);

  const routeMapPins = useMemo(() => {
    const list = [];
    if (station) {
      list.push({
        id: "station",
        label: station.name,
        sublabel: "Starting Station HQ",
        address: station.address,
        lat: station.lat,
        lng: station.lng,
        kind: "station"
      });
    }
    (routePlan?.optimizedStops || []).forEach((s) => {
      list.push({
        id: `stop-${s.id}`,
        label: `${s.delivery_no} · ${s.customer_name}`,
        sublabel: `Stop ${s.stepNumber} (${s.stepNumber === 1 ? `${formatDistance(s.legDistanceKm)} from station` : `${formatDistance(s.legDistanceKm)} from Stop ${s.stepNumber - 1}`}) · ${s.assigned_personnel}`,
        address: s.address || "",
        barangay: s.barangay,
        lat: s.lat,
        lng: s.lng,
        kind: "pending",
        stepNumber: s.stepNumber
      });
    });
    return list;
  }, [station, routePlan]);

  const routeMapLines = useMemo(() => {
    if (!routePlan?.polylinePoints || routePlan.polylinePoints.length < 2) return [];
    return [
      {
        id: "staff-optimized-route",
        points: routePlan.polylinePoints,
        color: "#0284c7",
        weight: 4,
        opacity: 0.85,
        label: `Optimized Route · ${formatDistance(routePlan.totalDistanceKm)} (~${routePlan.estimatedMinutes} min)`
      }
    ];
  }, [routePlan]);

  const assignUnassignedToSuggested = async (targetDriverName) => {
    const unassigned = openDeliveries.filter(
      (d) => !d.assigned_personnel || String(d.assigned_personnel).toLowerCase() === "unassigned"
    );
    if (unassigned.length === 0 || !targetDriverName) return;
    setError("");
    setSuccess("");
    setAssigningUnassigned(true);
    try {
      let assignedCount = 0;
      let skippedOverload = 0;
      for (const d of unassigned) {
        try {
          await apiFetch(`/api/deliveries/${d.id}`, {
            method: "PUT",
            body: JSON.stringify({ assigned_personnel: targetDriverName })
          });
          assignedCount += 1;
        } catch (err) {
          if (err?.status === 409 && err?.data?.overload) {
            skippedOverload += 1;
          } else {
            throw err;
          }
        }
      }
      if (assignedCount > 0 && skippedOverload === 0) {
        setSuccess(`Assigned ${assignedCount} unassigned stop${assignedCount > 1 ? "s" : ""} to ${targetDriverName}.`);
      } else if (assignedCount > 0 && skippedOverload > 0) {
        setSuccess(`Assigned ${assignedCount} stop${assignedCount > 1 ? "s" : ""} to ${targetDriverName}. ${skippedOverload} skipped so the vehicle stays within max load.`);
      } else if (skippedOverload > 0) {
        setError(`${targetDriverName}'s vehicle does not have enough remaining space for the unassigned stops.`);
      }
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to assign unassigned deliveries.");
    } finally {
      setAssigningUnassigned(false);
    }
  };
  const submitCreateDelivery = async (allowOverload = false) => {
    setError("");
    setSuccess("");
    try {
      await apiFetch("/api/deliveries", {
        method: "POST",
        body: JSON.stringify({
          order_id: String(orderId),
          assigned_personnel: personnel,
          scheduled_datetime: schedule,
          notes,
          allowOverload
        })
      });
      setSuccess("Delivery record created with status Pending.");
      setShowCreate(false);
      setCreateOverloadWarning(null);
      setNotes("");
      loadAll();
    } catch (err) {
      if (err?.status === 409 && err?.data?.overload) {
        setCreateOverloadWarning(err.data);
      } else {
        setError(err instanceof Error ? err.message : "Unable to create delivery.");
      }
    }
  };
  const handleCreateDelivery = async (e) => {
    e.preventDefault();
    await submitCreateDelivery(false);
  };
  const updateStatus = async (d, nextStatus) => {
    setError("");
    setSuccess("");
    await apiFetch(`/api/deliveries/${d.id}`, {
      method: "PUT",
      body: JSON.stringify({ status: nextStatus })
    });
    setSuccess(`Updated ${d.delivery_no} status to ${nextStatus}.`);
    if (nextStatus === "Delivered" && Number(d.order_total || 0) - Number(d.amount_paid || 0) > 0) {
      setCollectOrder(d);
      setCollectAmount(
        String(Number(d.order_total || 0) - Number(d.amount_paid || 0))
      );
    }
    loadAll();
  };
  const submitReschedule = async (allowOverload = false) => {
    if (!reschedTarget) return;
    setError("");
    setSuccess("");
    try {
      await apiFetch(`/api/deliveries/${reschedTarget.id}`, {
        method: "PUT",
        body: JSON.stringify({
          status: "Pending",
          assigned_personnel: reschedPersonnel,
          scheduled_datetime: reschedTime,
          notes: reschedNotes,
          allowOverload
        })
      });
      setSuccess(`Rescheduled ${reschedTarget.delivery_no} and returned status to Pending.`);
      setReschedTarget(null);
      setReschedOverloadWarning(null);
      loadAll();
    } catch (err) {
      if (err?.status === 409 && err?.data?.overload) {
        setReschedOverloadWarning(err.data);
      } else {
        setError(err instanceof Error ? err.message : "Unable to update delivery.");
      }
    }
  };
  const handleReschedule = async (e) => {
    e.preventDefault();
    await submitReschedule(false);
  };
  const handleCancel = async (e) => {
    e.preventDefault();
    if (!cancelTarget) return;
    await apiFetch(`/api/deliveries/${cancelTarget.id}`, {
      method: "PUT",
      body: JSON.stringify({
        status: "Cancelled",
        cancel_reason: cancelReason
      })
    });
    setSuccess(`Cancelled delivery ${cancelTarget.delivery_no}.`);
    setCancelTarget(null);
    setCancelReason("");
    loadAll();
  };
  const handleCollectPayment = async (e) => {
    e.preventDefault();
    if (!collectOrder) return;
    await apiFetch("/api/payments", {
      method: "POST",
      body: JSON.stringify({
        order_id: collectOrder.order_id,
        amount: Number(collectAmount),
        method: collectMethod,
        reference_note: `Collected upon delivery (${collectOrder.delivery_no})`
      })
    });
    setSuccess(`Recorded payment collected for ${collectOrder.order_no}.`);
    setCollectOrder(null);
    loadAll();
  };
  const updateDriverAvailability = async (drv, nextAvailability) => {
    setError("");
    setSuccess("");
    try {
      const res = await apiFetch("/api/driver/availability", {
        method: "PATCH",
        body: JSON.stringify({ driver_id: drv.id, availability: nextAvailability })
      });
      if (Array.isArray(res.drivers)) {
        setDrivers(res.drivers);
      } else {
        loadAll();
      }
      setSuccess(`Updated ${drv.name} availability to ${nextAvailability}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update driver availability.");
    }
  };
  const openCapEdit = (drv) => {
    const vType = drv.vehicle_type || "Tricycle";
    setCapEditDriver(drv);
    setCapVehicleType(vType);
    setCapCustomVehicle(!VEHICLE_PRESETS.includes(vType));
    setCapMinLoad(String(drv.min_load_capacity ?? 1));
    setCapMaxLoad(String(drv.max_load_capacity ?? 10));
    setError("");
  };

  const handleSaveDriverCapacity = async (e) => {
    e.preventDefault();
    if (!capEditDriver || savingCapacity) return;
    const minVal = Math.floor(Number(capMinLoad));
    const maxVal = Math.floor(Number(capMaxLoad));
    if (!capVehicleType.trim()) {
      setError("Please enter a vehicle or transport type.");
      return;
    }
    if (!Number.isFinite(minVal) || minVal < 0) {
      setError("Minimum load must be 0 or higher.");
      return;
    }
    if (!Number.isFinite(maxVal) || maxVal < 1) {
      setError("Maximum load must be at least 1.");
      return;
    }
    if (minVal > maxVal) {
      setError("Minimum load cannot be higher than maximum load.");
      return;
    }
    setSavingCapacity(true);
    setError("");
    setSuccess("");
    try {
      const res = await apiFetch("/api/driver/capacity", {
        method: "PATCH",
        body: JSON.stringify({
          driver_id: capEditDriver.id,
          vehicle_type: capVehicleType.trim(),
          min_load_capacity: minVal,
          max_load_capacity: maxVal
        })
      });
      if (Array.isArray(res.drivers)) {
        setDrivers(res.drivers);
      } else {
        loadAll();
      }
      setSuccess(`Updated ${capEditDriver.name}'s ${capVehicleType.trim()} load limit (Min ${minVal}, Max ${maxVal}).`);
      setCapEditDriver(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update driver vehicle capacity.");
    } finally {
      setSavingCapacity(false);
    }
  };

  const loadStatusBadgeClass = (status) => {
    switch (status) {
      case "Over Max":
        return "bg-red-50 text-red-700 border-red-200";
      case "Full":
        return "bg-amber-50 text-amber-800 border-amber-200";
      case "Below Min":
        return "bg-amber-50 text-amber-700 border-amber-200";
      case "Ready":
        return "bg-emerald-50 text-emerald-700 border-emerald-200";
      default:
        return "bg-slate-100 text-slate-600 border-slate-200";
    }
  };

  const availabilityBadgeClass = (avail) => {
    switch (avail) {
      case "Available":
        return "bg-emerald-50 text-emerald-700 border-emerald-200";
      case "On Delivery":
        return "bg-sky-50 text-sky-700 border-sky-200";
      case "On Break":
        return "bg-amber-50 text-amber-700 border-amber-200";
      default:
        return "bg-slate-100 text-slate-600 border-slate-200";
    }
  };
  const availabilityDotClass = (avail) => {
    switch (avail) {
      case "Available":
        return "bg-emerald-500";
      case "On Delivery":
        return "bg-sky-500";
      case "On Break":
        return "bg-amber-500";
      default:
        return "bg-slate-400";
    }
  };
  const filtered = statusFilter === "All" ? deliveries : deliveries.filter((d) => d.status === statusFilter);
  return <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Deliveries
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Schedule deliveries, assign drivers, and see the fastest stop order.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
    type="button"
    onClick={() => onOpenDeliveryReference("")}
    className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
  >
            <Printer className="h-4 w-4 text-sky-600" />
            Delivery Sheet
          </button>
          <button
    type="button"
    onClick={() => setShowCreate(true)}
    disabled={unscheduledOrders.length === 0}
    className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
  >
            <Plus className="h-4 w-4" />
            Add Delivery ({unscheduledOrders.length} Ready)
          </button>
        </div>
      </div>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          {error}
        </div>}
      {success && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
          {success}
        </div>}

      {showCreate && <form
    onSubmit={handleCreateDelivery}
    className="rounded-xl border border-slate-200 bg-white p-6 space-y-4"
  >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              Schedule Delivery
            </h2>
            <button
    type="button"
    onClick={() => {
      setShowCreate(false);
      setCreateOverloadWarning(null);
    }}
    className="text-xs text-slate-500"
  >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Order
              </label>
              <select
    required
    value={orderId}
    onChange={(e) => {
      setOrderId(e.target.value);
      setCreateOverloadWarning(null);
    }}
    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
  >
                {unscheduledOrders.map((o) => <option key={o.id} value={o.id}>
                    {o.order_no} — {o.customer_name} ({o.load_units || 0} load)
                  </option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Driver
              </label>
              {(() => {
                const driverNames = new Set(drivers.map((drv) => drv.name));
                const otherRoster = roster.filter((r) => !driverNames.has(r));
                return (
                  <div className="space-y-2">
                    <select
                      required={!customPersonnelMode}
                      value={customPersonnelMode ? "__custom__" : personnel}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCreateOverloadWarning(null);
                        if (val === "__custom__") {
                          setCustomPersonnelMode(true);
                          setPersonnel("");
                        } else {
                          setCustomPersonnelMode(false);
                          setPersonnel(val);
                        }
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                    >
                      <option value="">-- Select Delivery Rider --</option>
                      {drivers.length > 0 && (
                        <optgroup label="Delivery Riders (Driver Accounts)">
                          {drivers.map((drv) => (
                            <option key={drv.id} value={drv.name}>
                              {drv.name} — {drv.availability || "Available"} · {drv.vehicle_type || "Tricycle"} · {drv.current_load || 0}/{drv.max_load_capacity || 10} load
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {otherRoster.length > 0 && (
                        <optgroup label="Staff / Previous Personnel">
                          {otherRoster.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      <option value="__custom__">+ Enter custom rider name...</option>
                    </select>
                    {customPersonnelMode && (
                      <input
                        type="text"
                        required
                        value={personnel}
                        onChange={(e) => setPersonnel(e.target.value)}
                        placeholder="Type delivery rider name"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                      />
                    )}
                  </div>
                );
              })()}
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Date & Time
              </label>
              <input
    type="datetime-local"
    required
    value={schedule}
    onChange={(e) => setSchedule(e.target.value)}
    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
  />
            </div>
          </div>
          {(() => {
            const selectedOrder = unscheduledOrders.find((o) => String(o.id) === String(orderId));
            const selectedDriver = !customPersonnelMode
              ? drivers.find((d) => String(d.name || "").toLowerCase() === String(personnel || "").toLowerCase())
              : null;
            if (!selectedOrder || !selectedDriver) return null;
            const orderLoad = Number(selectedOrder.load_units || 0);
            const curLoad = Number(selectedDriver.current_load || 0);
            const projected = curLoad + orderLoad;
            const minCap = Number(selectedDriver.min_load_capacity ?? 1);
            const maxCap = Number(selectedDriver.max_load_capacity ?? 10);
            const isOver = projected > maxCap;
            const isBelowMin = projected > 0 && projected < minCap;
            return (
              <div className={`rounded-lg border px-3.5 py-2.5 text-xs ${isOver ? "border-red-200 bg-red-50 text-red-800" : isBelowMin ? "border-amber-200 bg-amber-50 text-amber-800" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>
                <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                  <span>
                    {selectedDriver.name}'s {selectedDriver.vehicle_type || "Tricycle"} Load Check
                  </span>
                  <span className="font-mono tabular-nums">
                    Current {curLoad} + Order {orderLoad} = {projected} / Max {maxCap} (Min {minCap})
                  </span>
                </div>
                <div className="mt-1 text-[11px]">
                  {isOver
                    ? `Warning: This goes ${projected - maxCap} container(s) over ${selectedDriver.name}'s max limit. Pick another driver or click Assign Anyway below.`
                    : isBelowMin
                    ? `Below minimum trip load (${projected} of ${minCap}). You can still assign more orders to fill this trip.`
                    : "Good fit — stays within the vehicle's min and max load."}
                </div>
              </div>
            );
          })()}
          {createOverloadWarning && (
            <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-800 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
                {createOverloadWarning.error}
              </span>
              <button
                type="button"
                onClick={() => submitCreateDelivery(true)}
                className="rounded-md bg-red-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-red-700"
              >
                Assign Anyway
              </button>
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Notes (Optional)
            </label>
            <input
    type="text"
    value={notes}
    onChange={(e) => setNotes(e.target.value)}
    placeholder="e.g. Collect balance upon arrival"
    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
  />
          </div>
          <div className="flex justify-end gap-2">
            <button
    type="button"
    onClick={() => {
      setShowCreate(false);
      setCreateOverloadWarning(null);
    }}
    className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium"
  >
              Cancel
            </button>
            <button
    type="submit"
    className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700"
  >
              Save Delivery
            </button>
          </div>
        </form>}

      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Driver Status & Vehicle Load</h2>
            <p className="text-xs text-slate-500">
              See who is free and how full each vehicle is before assigning deliveries.
            </p>
          </div>
          {drivers.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-emerald-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                {drivers.filter((d) => (d.availability || "Available") === "Available").length} Available
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-sky-700">
                <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
                {drivers.filter((d) => d.availability === "On Delivery").length} On Delivery
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-slate-600">
                {drivers.filter((d) => d.availability === "On Break" || d.availability === "Off Duty").length} Break / Off Duty
              </span>
            </div>
          )}
        </div>
        {drivers.length === 0 ? (
          <div className="text-xs text-slate-500">
            No active driver accounts found. Administrators can add drivers under Staff & Drivers.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {drivers.map((drv) => {
              const avail = drv.availability || "Available";
              const curLoad = Number(drv.current_load || 0);
              const minCap = Number(drv.min_load_capacity ?? 1);
              const maxCap = Math.max(1, Number(drv.max_load_capacity ?? 10));
              const pct = Math.min(100, Math.round((curLoad / maxCap) * 100));
              const lStatus = drv.load_status || "Empty";
              const barColor =
                lStatus === "Over Max"
                  ? "bg-red-500"
                  : lStatus === "Full"
                  ? "bg-amber-500"
                  : lStatus === "Below Min"
                  ? "bg-amber-400"
                  : lStatus === "Ready"
                  ? "bg-emerald-500"
                  : "bg-slate-300";
              return (
                <div
                  key={drv.id}
                  className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">{drv.name}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                        <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold ${availabilityBadgeClass(avail)}`}>
                          <span className={`h-1.5 w-1.5 rounded-full ${availabilityDotClass(avail)}`} />
                          {avail}
                        </span>
                        <span className="font-mono tabular-nums">
                          {drv.active_deliveries || 0} stops
                        </span>
                      </div>
                    </div>
                    <select
                      aria-label={`Availability for ${drv.name}`}
                      value={avail}
                      onChange={(e) => updateDriverAvailability(drv, e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 shrink-0"
                    >
                      <option value="Available">Available</option>
                      <option value="On Delivery">On Delivery</option>
                      <option value="On Break">On Break</option>
                      <option value="Off Duty">Off Duty</option>
                    </select>
                  </div>

                  <div className="rounded-md border border-slate-200 bg-white p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold text-slate-700 inline-flex items-center gap-1">
                        <Truck className="h-3 w-3 text-slate-400" />
                        {drv.vehicle_type || "Tricycle"}
                      </span>
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${loadStatusBadgeClass(lStatus)}`}>
                        {lStatus}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div className={`h-full transition-all ${barColor}`} style={{ width: `${pct}%` }} />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 font-mono tabular-nums">
                      <span>
                        Load: <strong className="text-slate-900">{curLoad}</strong> / {maxCap}
                      </span>
                      <span className="text-slate-500">
                        Min {minCap} · {drv.remaining_capacity ?? Math.max(0, maxCap - curLoad)} free
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => openCapEdit(drv)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-700 hover:text-sky-900"
                    >
                      <Edit2 className="h-3 w-3" />
                      Edit Vehicle & Load Limits
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-700 border border-sky-200">
              <Route className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Best Delivery Route & Nearest Stop
              </h2>
              <p className="text-xs text-slate-500">
                Automatically finds the nearest delivery first, avoids going back and forth, and groups deliveries in the same area.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-[11px] font-medium text-slate-500" htmlFor="staff-route-filter">
              Show route for:
            </label>
            <select
              id="staff-route-filter"
              value={routeDriverFilter}
              onChange={(e) => setRouteDriverFilter(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
            >
              <option value="All">All Pending Deliveries ({openDeliveries.length})</option>
              <option value="__unassigned__">Unassigned Deliveries</option>
              {drivers.map((drv) => (
                <option key={drv.id} value={drv.name}>
                  {drv.name} ({drv.availability || "Available"})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setShowRoutePlanner((v) => !v)}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {showRoutePlanner ? "Hide Map & Stops" : "Show Map & Stops"}
            </button>
          </div>
        </div>

        {!routePlan || routePlan.optimizedStops.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 px-4 py-4 text-xs text-slate-500">
            No pending deliveries match the selected filter.
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-emerald-800 inline-flex items-center gap-1">
                    <Compass className="h-3.5 w-3.5" />
                    Nearest Delivery (Go First)
                  </span>
                  <span className="font-mono text-xs font-bold text-emerald-800 tabular-nums">
                    {formatDistance(routePlan.nearestStop?.distanceKm)} · ~{routePlan.nearestStop?.estimatedMinutes} min
                  </span>
                </div>
                <div className="mt-1 text-xs font-semibold text-slate-900">
                  {routePlan.nearestStop?.customer_name} ({routePlan.nearestStop?.delivery_no})
                </div>
                <div className="text-[11px] text-slate-600">
                  {routePlan.nearestStop?.barangay || "Binalbagan"}
                </div>
              </div>

              <div className="rounded-lg border border-sky-200 bg-sky-50/70 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-sky-800">
                    Total Trip Distance
                  </span>
                  {optimizingRoute && (
                    <span className="text-[10px] text-sky-700">Updating route...</span>
                  )}
                </div>
                <div className="mt-1 font-mono text-xs font-bold text-slate-900 tabular-nums">
                  {formatDistance(routePlan.totalDistanceKm)} · about {routePlan.estimatedMinutes} min ({routePlan.optimizedStops.length} stops)
                </div>
                <div className="text-[11px] text-emerald-700 font-medium">
                  {routePlan.distanceSavedKm >= 0.05
                    ? `Saves ${formatDistance(routePlan.distanceSavedKm)} (${routePlan.percentSaved}% shorter)`
                    : "Shortest nearest-first order ready"}
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 flex flex-col justify-between gap-2">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wide text-slate-600">
                    Recommended Rider
                  </div>
                  <div className="mt-1 text-xs font-semibold text-slate-900">
                    {(routePlan.suggestedDriver || drivers.find((d) => d.availability === "Available"))
                      ? `${(routePlan.suggestedDriver || drivers.find((d) => d.availability === "Available")).name} (${(routePlan.suggestedDriver || drivers.find((d) => d.availability === "Available")).availability})`
                      : "No Available driver right now"}
                  </div>
                </div>
                {(() => {
                  const unassignedCount = openDeliveries.filter(
                    (d) => !d.assigned_personnel || String(d.assigned_personnel).toLowerCase() === "unassigned"
                  ).length;
                  const bestDrv = routePlan.suggestedDriver || drivers.find((d) => d.availability === "Available");
                  if (unassignedCount > 0 && bestDrv) {
                    return (
                      <button
                        type="button"
                        disabled={assigningUnassigned}
                        onClick={() => assignUnassignedToSuggested(bestDrv.name)}
                        className="w-fit rounded-md bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
                      >
                        {assigningUnassigned
                          ? "Assigning..."
                          : `Assign ${unassignedCount} Unassigned to ${bestDrv.name}`}
                      </button>
                    );
                  }
                  return (
                    <div className="text-[11px] text-slate-500">
                      {routePlan.clusters?.[0]
                        ? `${routePlan.clusters[0].count} stops in ${routePlan.clusters[0].barangay} — deliver together`
                        : `Follow Stop 1 to Stop ${routePlan.optimizedStops.length} in order`}
                    </div>
                  );
                })()}
              </div>
            </div>

            {showRoutePlanner && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                <div className="lg:col-span-5 space-y-2">
                  <div className="text-xs font-semibold text-slate-700">
                    Recommended Delivery Order (click a stop to highlight on map)
                  </div>
                  <div className="max-h-[300px] overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200">
                    {routePlan.optimizedStops.map((stop) => {
                      const pinKey = `stop-${stop.id}`;
                      const isHighlighted = selectedRoutePinId === pinKey;
                      return (
                        <button
                          key={stop.id}
                          type="button"
                          onClick={() => setSelectedRoutePinId(pinKey)}
                          className={`w-full text-left p-3 flex items-start justify-between gap-2 text-xs transition-colors ${
                            isHighlighted ? "bg-sky-50" : "bg-white hover:bg-slate-50"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  stop.stepNumber === 1
                                    ? "bg-emerald-600 text-white"
                                    : "bg-slate-900 text-white"
                                }`}
                              >
                                {stop.stepNumber === 1 ? "Stop 1 · Nearest" : `Stop ${stop.stepNumber}`}
                              </span>
                              <span className="font-mono font-semibold text-slate-900">{stop.delivery_no}</span>
                              <span className="text-slate-700 font-medium truncate">{stop.customer_name}</span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500 truncate">
                              {stop.address}{stop.barangay ? ` (${stop.barangay})` : ""} · Rider: {stop.assigned_personnel}
                            </div>
                          </div>
                          <div className="text-right shrink-0 text-[11px] tabular-nums">
                            <div className="font-semibold text-sky-700">{formatDistance(stop.legDistanceKm)}</div>
                            <div className="text-slate-400">
                              {stop.stepNumber === 1 ? `from station · ~${stop.legMinutes}m` : `from Stop ${stop.stepNumber - 1} · ~${stop.legMinutes}m`}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  {Array.isArray(routePlan.recommendations) && routePlan.recommendations.length > 0 && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Tips to Deliver Faster
                      </div>
                      {routePlan.recommendations.map((rec, idx) => (
                        <div key={idx} className="text-[11px] text-slate-700">
                          <span className="font-semibold text-slate-900">{rec.title}:</span> {rec.detail}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="lg:col-span-7">
                  <LocationMap
                    centerLat={station?.lat || 10.1935}
                    centerLng={station?.lng || 122.8586}
                    zoom={14}
                    pins={routeMapPins}
                    routes={routeMapLines}
                    selectedPinId={selectedRoutePinId}
                    onSelectPin={(pin) => setSelectedRoutePinId(pin.id)}
                    fitToContent={routeMapPins.length > 1}
                    heightClass="h-[340px]"
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {
    /* Status Filter Tabs */
  }
      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit">
        {["All", "Pending", "Preparing", "Out for Delivery", "Delivered", "Cancelled"].map(
    (st) => <button
      key={st}
      type="button"
      onClick={() => setStatusFilter(st)}
      className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${statusFilter === st ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
    >
              {st}
            </button>
  )}
      </div>

      <div className="space-y-3">
        {filtered.map((d) => {
    const balance = Math.max(0, Number(d.order_total || 0) - Number(d.amount_paid || 0));
    const routeMeta = stopMetaById.get(String(d.id));
    return <div
      key={d.id}
      className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
    >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {routeMeta && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        routeMeta.stepNumber === 1
                          ? "bg-emerald-600 text-white"
                          : "bg-slate-900 text-white"
                      }`}
                    >
                      {routeMeta.stepNumber === 1 ? "Stop 1 · Nearest" : `Stop ${routeMeta.stepNumber}`}
                    </span>
                  )}
                  <span className="font-mono font-bold text-slate-900">{d.delivery_no}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-600">{d.order_no}</span>
                  <span aria-hidden="true">·</span>
                  <span
      className={`font-semibold ${d.status === "Delivered" ? "text-emerald-700" : d.status === "Out for Delivery" ? "text-sky-700" : d.status === "Preparing" ? "text-amber-700" : d.status === "Cancelled" ? "text-red-700" : "text-slate-700"}`}
    >
                    {d.status}
                  </span>
                </div>
                <div className="text-sm font-semibold text-slate-900">{d.customer_name}</div>
                <div className="text-xs text-slate-600">
                  {d.address} ({d.barangay})
                  {d.landmark_notes ? ` \xB7 Landmark: ${d.landmark_notes}` : ""}
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <Truck className="h-3.5 w-3.5" /> {d.assigned_personnel}
                    {d.delivery_vehicle ? ` (${d.delivery_vehicle})` : ""}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums text-slate-700 font-medium">
                    <Package className="h-3.5 w-3.5 text-slate-400" />
                    Load: {d.load_units || 0}
                  </span>
                  <span className="font-mono tabular-nums">
                    Schedule: {formatDateTime(d.scheduled_datetime)}
                  </span>
                  {balance > 0 && d.status !== "Cancelled" && <span className="font-mono font-semibold text-amber-700">
                      Balance: {formatCurrency(balance)}
                    </span>}
                </div>
                {d.notes && <div className="text-xs text-slate-500">Note: {d.notes}</div>}
                {d.cancel_reason && <div className="text-xs text-red-700">Cancelled: {d.cancel_reason}</div>}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
      type="button"
      onClick={() => onOpenDeliveryReference(d.share_token)}
      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
    >
                  <MapPin className="h-3.5 w-3.5 text-sky-600" />
                  Delivery Sheet
                </button>
                <button
      type="button"
      onClick={() => copyShareLink(d)}
      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
    >
                  {copiedToken === d.share_token ? <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      Copied
                    </> : <>
                      <Link2 className="h-3.5 w-3.5 text-slate-500" />
                      Copy Link
                    </>}
                </button>

                {d.status === "Pending" && <button
      type="button"
      onClick={() => updateStatus(d, "Preparing")}
      className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
    >
                    Mark Preparing
                  </button>}

                {d.status === "Preparing" && <button
      type="button"
      onClick={() => updateStatus(d, "Out for Delivery")}
      className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700"
    >
                    Out for Delivery
                  </button>}

                {d.status === "Out for Delivery" && <button
      type="button"
      onClick={() => updateStatus(d, "Delivered")}
      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
    >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Mark Delivered
                  </button>}

                {["Pending", "Preparing", "Out for Delivery"].includes(d.status) && <>
                    <button
      type="button"
      onClick={() => {
        const currentAssigned = d.assigned_personnel && d.assigned_personnel !== "Unassigned" ? d.assigned_personnel : "";
        const inList = !currentAssigned || drivers.some((drv) => drv.name === currentAssigned) || roster.includes(currentAssigned);
        setReschedTarget(d);
        setReschedPersonnel(currentAssigned);
        setCustomReschedMode(!inList && Boolean(currentAssigned));
        setReschedTime(d.scheduled_datetime.slice(0, 16));
        setReschedNotes(d.notes || "");
      }}
      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
    >
                      <Calendar className="h-3.5 w-3.5" /> Reschedule
                    </button>
                    <button
      type="button"
      onClick={() => {
        setCancelTarget(d);
        setCancelReason("");
      }}
      className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
    >
                      <XCircle className="h-3.5 w-3.5" /> Cancel
                    </button>
                  </>}
              </div>
            </div>;
  })}
      </div>

      {
    /* Reschedule / Reassign / Failed Delivery Modal */
  }
      {reschedTarget && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
    onSubmit={handleReschedule}
    className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-xl"
  >
            <h3 className="text-sm font-semibold text-slate-900">
              Change Driver or Time — {reschedTarget.delivery_no}
            </h3>
            <p className="text-xs text-slate-600">
              Sets status back to Pending with the new schedule or driver. Order load:{" "}
              <span className="font-mono font-semibold text-slate-900">
                {reschedTarget.load_units || 0} containers
              </span>.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Driver
              </label>
              {(() => {
                const driverNames = new Set(drivers.map((drv) => drv.name));
                const otherRoster = roster.filter((r) => !driverNames.has(r));
                return (
                  <div className="space-y-2">
                    <select
                      required={!customReschedMode}
                      value={customReschedMode ? "__custom__" : reschedPersonnel}
                      onChange={(e) => {
                        const val = e.target.value;
                        setReschedOverloadWarning(null);
                        if (val === "__custom__") {
                          setCustomReschedMode(true);
                          setReschedPersonnel("");
                        } else {
                          setCustomReschedMode(false);
                          setReschedPersonnel(val);
                        }
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                    >
                      <option value="">-- Select Delivery Rider --</option>
                      {drivers.length > 0 && (
                        <optgroup label="Delivery Riders (Driver Accounts)">
                          {drivers.map((drv) => (
                            <option key={drv.id} value={drv.name}>
                              {drv.name} — {drv.availability || "Available"} · {drv.vehicle_type || "Tricycle"} · {drv.current_load || 0}/{drv.max_load_capacity || 10} load
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {otherRoster.length > 0 && (
                        <optgroup label="Staff / Previous Personnel">
                          {otherRoster.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      <option value="__custom__">+ Enter custom rider name...</option>
                    </select>
                    {customReschedMode && (
                      <input
                        type="text"
                        required
                        value={reschedPersonnel}
                        onChange={(e) => setReschedPersonnel(e.target.value)}
                        placeholder="Type delivery rider name"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                      />
                    )}
                  </div>
                );
              })()}
            </div>
            {(() => {
              const targetDriver = !customReschedMode
                ? drivers.find((d) => String(d.name || "").toLowerCase() === String(reschedPersonnel || "").toLowerCase())
                : null;
              if (!targetDriver) return null;
              const alreadyAssigned =
                String(reschedTarget.assigned_personnel || "").trim().toLowerCase() ===
                String(targetDriver.name || "").trim().toLowerCase();
              const orderLoad = Number(reschedTarget.load_units || 0);
              const curLoad = Number(targetDriver.current_load || 0);
              const projected = alreadyAssigned ? curLoad : curLoad + orderLoad;
              const minCap = Number(targetDriver.min_load_capacity ?? 1);
              const maxCap = Number(targetDriver.max_load_capacity ?? 10);
              const isOver = projected > maxCap;
              return (
                <div className={`rounded-lg border px-3 py-2 text-xs ${isOver ? "border-red-200 bg-red-50 text-red-800" : "border-slate-200 bg-slate-50 text-slate-700"}`}>
                  <div className="font-mono tabular-nums font-semibold">
                    After change: {projected} / Max {maxCap} (Min {minCap}) on {targetDriver.vehicle_type || "Tricycle"}
                  </div>
                  {isOver && (
                    <div className="mt-0.5 text-[11px]">
                      Goes over {targetDriver.name}'s max limit by {projected - maxCap} container(s).
                    </div>
                  )}
                </div>
              );
            })()}
            {reschedOverloadWarning && (
              <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-800 space-y-2">
                <div className="flex items-start gap-1.5 font-medium">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
                  <span>{reschedOverloadWarning.error}</span>
                </div>
                <button
                  type="button"
                  onClick={() => submitReschedule(true)}
                  className="rounded-md bg-red-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-red-700"
                >
                  Assign Anyway
                </button>
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                New Date & Time
              </label>
              <input
    type="datetime-local"
    required
    value={reschedTime}
    onChange={(e) => setReschedTime(e.target.value)}
    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
  />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Note (Optional)
              </label>
              <input
    type="text"
    value={reschedNotes}
    onChange={(e) => setReschedNotes(e.target.value)}
    placeholder="e.g. Customer unavailable, moved to tomorrow"
    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
  />
            </div>
            <div className="flex justify-end gap-2">
              <button
    type="button"
    onClick={() => {
      setReschedTarget(null);
      setReschedOverloadWarning(null);
    }}
    className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium"
  >
                Cancel
              </button>
              <button
    type="submit"
    className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white"
  >
                Save Changes
              </button>
            </div>
          </form>
        </div>}

      {capEditDriver && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
    onSubmit={handleSaveDriverCapacity}
    className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-xl"
  >
            <h3 className="text-sm font-semibold text-slate-900">
              Vehicle & Load Limits — {capEditDriver.name}
            </h3>
            <p className="text-xs text-slate-600">
              Set the transport used and how many containers this driver can carry per trip.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Vehicle / Transport Used
              </label>
              <div className="space-y-2">
                <select
                  value={capCustomVehicle ? "__other__" : capVehicleType}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === "__other__") {
                      setCapCustomVehicle(true);
                      setCapVehicleType("");
                    } else {
                      setCapCustomVehicle(false);
                      setCapVehicleType(val);
                    }
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  {VEHICLE_PRESETS.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                  <option value="__other__">+ Other transport...</option>
                </select>
                {capCustomVehicle && (
                  <input
                    type="text"
                    required
                    value={capVehicleType}
                    onChange={(e) => setCapVehicleType(e.target.value)}
                    placeholder="e.g. Sidecar Bike, Boat, Van"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
                  />
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Min Load (containers)
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  required
                  value={capMinLoad}
                  onChange={(e) => setCapMinLoad(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Max Load (containers)
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={capMaxLoad}
                  onChange={(e) => setCapMaxLoad(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCapEditDriver(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingCapacity}
                className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-60"
              >
                {savingCapacity ? "Saving..." : "Save Limits"}
              </button>
            </div>
          </form>
        </div>}

      {
    /* Cancel Delivery Modal */
  }
      {cancelTarget && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
    onSubmit={handleCancel}
    className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-xl"
  >
            <h3 className="text-sm font-semibold text-slate-900">
              Cancel Delivery {cancelTarget.delivery_no}
            </h3>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Reason *
              </label>
              <input
    type="text"
    required
    value={cancelReason}
    onChange={(e) => setCancelReason(e.target.value)}
    placeholder="Enter reason"
    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
  />
            </div>
            <div className="flex justify-end gap-2">
              <button
    type="button"
    onClick={() => setCancelTarget(null)}
    className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium"
  >
                Keep
              </button>
              <button
    type="submit"
    className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white"
  >
                Cancel Delivery
              </button>
            </div>
          </form>
        </div>}

      {
    /* Collect Payment on Delivery Modal */
  }
      {collectOrder && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
    onSubmit={handleCollectPayment}
    className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-xl"
  >
            <h3 className="text-sm font-semibold text-slate-900">
              Collect Payment — {collectOrder.order_no}
            </h3>
            <p className="text-xs text-slate-600">
              Record Cash or GCash collected by {collectOrder.assigned_personnel}.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Amount (₱)
              </label>
              <input
    type="number"
    step="0.01"
    min="0.01"
    required
    value={collectAmount}
    onChange={(e) => setCollectAmount(e.target.value)}
    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
  />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Payment Method
              </label>
              <select
    value={collectMethod}
    onChange={(e) => setCollectMethod(e.target.value)}
    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
  >
                <option value="Cash">Cash</option>
                <option value="GCash">GCash</option>
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button
    type="button"
    onClick={() => setCollectOrder(null)}
    className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium"
  >
                Skip for Now
              </button>
              <button
    type="submit"
    className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white"
  >
                Save Payment
              </button>
            </div>
          </form>
        </div>}
    </div>;
};
export {
  DeliveriesTrackingView
};
