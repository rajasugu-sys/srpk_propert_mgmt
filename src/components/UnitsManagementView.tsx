import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Home,
  MapPin,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useLayoutMode } from '../context/LayoutModeContext';
import {
  PropertyHouse,
  TenantRecord,
  Unit,
  UnitStatus,
  UtilityProvider,
} from '../types/estate';
import {
  formatFloorLabel,
  getFloorSortRank,
  getHouseFloorOptions,
  getUnitDisplayName,
  getUnitOriginalName,
} from '../utils/billingEngine';
import { buildCanonicalHouseId } from '../services/supabaseData';
import { safeUiText } from '../utils/errorFormat';
import { MobileShellHeader } from './MobileShellHeader';

interface UnitsManagementViewProps {
  properties: PropertyHouse[];
  units: Unit[];
  tenants: TenantRecord[];
  selectedPropertyId: string;
  initialTab?: 'properties' | 'units';
  onBack: () => void;
  onChangeSelectedPropertyId: (propertyId: string) => void;
  onSaveProperty: (
    property: PropertyHouse,
    isNew: boolean
  ) => Promise<boolean> | boolean | void;
  onDeleteProperty: (propertyId: string) => Promise<boolean> | boolean | void;
  onSaveUnit: (unit: Unit, isNew: boolean) => Promise<boolean> | boolean | void;
  onDeleteUnit: (unitId: string) => Promise<boolean> | boolean | void;
  isReadOnly?: boolean;
}

export const UnitsManagementView: React.FC<UnitsManagementViewProps> = ({
  properties,
  units,
  tenants,
  selectedPropertyId,
  initialTab = 'properties',
  onBack,
  onChangeSelectedPropertyId,
  onSaveProperty,
  onDeleteProperty,
  onSaveUnit,
  onDeleteUnit,
  isReadOnly = false,
}) => {
  const { isDesktopLayout } = useLayoutMode();
  const [activeTab, setActiveTab] = useState<'properties' | 'units'>(initialTab);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // House (Property) Modal State
  const [showPropertyModal, setShowPropertyModal] = useState(false);
  const [editingPropertyId, setEditingPropertyId] = useState<string | null>(null);
  const [propertyName, setPropertyName] = useState('');
  const [address, setAddress] = useState('');
  const [totalFloors, setTotalFloors] = useState('3');
  const [commonEbRrNumber, setCommonEbRrNumber] = useState('');
  const [commonEbAccountNumber, setCommonEbAccountNumber] = useState('');
  const [houseWaterRrNumber, setHouseWaterRrNumber] = useState('');
  const [houseWaterRrNumber2, setHouseWaterRrNumber2] = useState('');
  const [utilityProvider, setUtilityProvider] = useState<UtilityProvider>('BESCOM');
  const [propertyFormError, setPropertyFormError] = useState<string | null>(null);

  // Unit Modal State
  const [showUnitModal, setShowUnitModal] = useState(false);
  const [editingUnitId, setEditingUnitId] = useState<string | null>(null);
  const [parentPropertyId, setParentPropertyId] = useState<string>(
    properties[0]?.property_id || ''
  );
  const [unitName, setUnitName] = useState('');
  const [unitType, setUnitType] = useState('2BHK');
  const [floor, setFloor] = useState('Ground Floor');
  const [ebRrNumber, setEbRrNumber] = useState('');
  const [ebAccountNumber, setEbAccountNumber] = useState('');
  const [waterRrNumber, setWaterRrNumber] = useState('');
  const [waterRrNumber2, setWaterRrNumber2] = useState('');
  const [status, setStatus] = useState<UnitStatus>('VACANT');
  const [unitFormError, setUnitFormError] = useState<string | null>(null);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [isSavingProperty, setIsSavingProperty] = useState(false);
  const [isSavingUnit, setIsSavingUnit] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<
    | { type: 'property'; id: string; name: string }
    | { type: 'unit'; id: string; name: string }
    | null
  >(null);

  const visibleProperties = useMemo(
    () =>
      selectedPropertyId === 'ALL'
        ? properties
        : properties.filter((p) => p.property_id === selectedPropertyId),
    [properties, selectedPropertyId]
  );

  const selectedParentHouse = useMemo(
    () => properties.find((p) => p.property_id === parentPropertyId) || null,
    [properties, parentPropertyId]
  );

  const availableFloorsForSelectedHouse = useMemo(
    () => getHouseFloorOptions(selectedParentHouse, editingUnitId ? floor : undefined),
    [selectedParentHouse, editingUnitId, floor]
  );

  // Property Modal Handlers
  const openAddPropertyModal = () => {
    setEditingPropertyId(null);
    setPropertyName('');
    setAddress('');
    setTotalFloors('3');
    setCommonEbRrNumber('');
    setCommonEbAccountNumber('');
    setHouseWaterRrNumber('');
    setHouseWaterRrNumber2('');
    setUtilityProvider('BESCOM');
    setPropertyFormError(null);
    setShowPropertyModal(true);
  };

  const openEditPropertyModal = (prop: PropertyHouse) => {
    setEditingPropertyId(prop.property_id);
    setPropertyName(prop.property_name);
    setAddress(prop.address);
    setTotalFloors(String(prop.total_floors));
    setCommonEbRrNumber(prop.common_eb_rr_number);
    setCommonEbAccountNumber(prop.common_eb_account_number || '');
    setHouseWaterRrNumber(prop.water_rr_number || '');
    setHouseWaterRrNumber2(prop.water_rr_number2 || '');
    setUtilityProvider(prop.utility_provider);
    setPropertyFormError(null);
    setShowPropertyModal(true);
  };

  const handlePropertySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPropertyFormError(null);
    const floorsNum = Math.max(1, Math.round(Number(totalFloors) || 0));
    if (!propertyName.trim() || !commonEbRrNumber.trim() || floorsNum < 1) {
      setPropertyFormError(
        'Property Name, Total Floors (>=1), and Common EB RR Number are required.'
      );
      return;
    }

    const existing = editingPropertyId
      ? properties.find((p) => p.property_id === editingPropertyId)
      : undefined;

    const canonicalId = existing?.property_id || buildCanonicalHouseId(propertyName.trim());
    if (!existing && properties.some((p) => p.property_id === canonicalId)) {
      setPropertyFormError(
        `A house with a matching name/ID ("${canonicalId}") already exists.`
      );
      return;
    }

    const nextFloors = Array.from({ length: floorsNum }, (_, i) => formatFloorLabel(i));
    const nextProp: PropertyHouse = {
      property_id: canonicalId,
      property_name: propertyName.trim(),
      address: address.trim() || 'Address pending',
      total_floors: floorsNum,
      floors: nextFloors,
      common_eb_rr_number: commonEbRrNumber.trim(),
      common_eb_account_number: commonEbAccountNumber.trim() || undefined,
      water_rr_number: houseWaterRrNumber.trim() || undefined,
      water_rr_number2: houseWaterRrNumber2.trim() || undefined,
      utility_provider: utilityProvider,
    };

    setIsSavingProperty(true);
    try {
      const ok = await onSaveProperty(nextProp, !existing);
      if (ok === false) {
        setPropertyFormError(
          'Failed saving house to Supabase. Check the error banner and try again.'
        );
        return;
      }
      setShowPropertyModal(false);
    } finally {
      setIsSavingProperty(false);
    }
  };

  // Unit Modal Handlers
  const openAddUnitModal = (defaultPropId?: string) => {
    const chosenPropId =
      defaultPropId ||
      (selectedPropertyId !== 'ALL' ? selectedPropertyId : properties[0]?.property_id) ||
      '';
    const chosenHouse = properties.find((p) => p.property_id === chosenPropId) || null;
    const floorOpts = getHouseFloorOptions(chosenHouse);
    setEditingUnitId(null);
    setParentPropertyId(chosenPropId);
    setUnitName('');
    setUnitType('2BHK');
    setFloor(floorOpts[0] || 'Ground Floor');
    setEbRrNumber('');
    setEbAccountNumber('');
    setWaterRrNumber('');
    setWaterRrNumber2('');
    setStatus('VACANT');
    setUnitFormError(null);
    setShowUnitModal(true);
  };

  const openEditUnitModal = (unit: Unit) => {
    setEditingUnitId(unit.unit_id);
    setParentPropertyId(unit.property_id);
    setUnitName(getUnitOriginalName(unit));
    setUnitType(unit.unit_type);
    setFloor(unit.floor);
    setEbRrNumber(unit.eb_rr_number);
    setEbAccountNumber(unit.eb_account_number || '');
    setWaterRrNumber(unit.water_rr_number);
    setWaterRrNumber2(unit.water_rr_number2 || '');
    setStatus(unit.status);
    setUnitFormError(null);
    setShowUnitModal(true);
  };

  const handleUnitSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnitFormError(null);

    if (
      !parentPropertyId ||
      !unitName.trim() ||
      !unitType.trim() ||
      !floor.trim() ||
      !ebRrNumber.trim() ||
      !waterRrNumber.trim()
    ) {
      setUnitFormError(
        'Parent House, Unit Name, Unit Type, Floor, EB RR Number, and Water RR Number are required.'
      );
      return;
    }

    const existing = editingUnitId
      ? units.find((u) => u.unit_id === editingUnitId)
      : undefined;
    const parentHouse = properties.find((p) => p.property_id === parentPropertyId);
    const originalUnitName = unitName.trim();
    const effectiveStatus: UnitStatus = existing ? existing.status : 'VACANT';

    const nextUnit: Unit = {
      unit_id: existing?.unit_id || `UNIT-${Date.now().toString().slice(-6)}`,
      property_id: parentPropertyId,
      unit_name: originalUnitName,
      default_unit_name: originalUnitName,
      unit_type: unitType.trim(),
      floor: floor.trim(),
      eb_rr_number: ebRrNumber.trim(),
      eb_account_number: ebAccountNumber.trim() || undefined,
      water_rr_number: waterRrNumber.trim(),
      water_rr_number2: waterRrNumber2.trim() || undefined,
      base_rent: 0,
      security_deposit: 0,
      address: existing?.address || parentHouse?.address || '',
      status: effectiveStatus,
      current_tenant_id:
        effectiveStatus === 'VACANT' ? null : existing?.current_tenant_id || null,
      last_water_reading_1: existing?.last_water_reading_1 ?? 0,
      last_water_reading_2: existing?.last_water_reading_2 ?? 0,
    };

    setIsSavingUnit(true);
    try {
      const ok = await onSaveUnit(nextUnit, !existing);
      if (ok === false) {
        setUnitFormError(
          'Failed saving unit to Supabase. Check the error banner and try again.'
        );
        return;
      }
      setShowUnitModal(false);
    } finally {
      setIsSavingUnit(false);
    }
  };

  const copyValue = async (val: string, key: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="min-h-full">
      <MobileShellHeader
        title={activeTab === 'properties' ? 'Properties & Houses' : 'Units & RR Numbers'}
        subtitle={`${properties.length} Houses · ${units.length} Units`}
        onBack={onBack}
        rightSlot={
          !isReadOnly ? (
            <button
              type="button"
              onClick={() =>
                activeTab === 'properties'
                  ? openAddPropertyModal()
                  : openAddUnitModal()
              }
              disabled={activeTab === 'units' && properties.length === 0}
              className="inline-flex items-center gap-1 rounded-xl bg-white text-[#3E8E41] px-3 py-1.5 text-xs font-bold shadow-2xs hover:bg-emerald-50 disabled:opacity-50 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{activeTab === 'properties' ? 'Add House' : 'Add Unit'}</span>
            </button>
          ) : undefined
        }
      >
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-white/15">
          <button
            type="button"
            onClick={() => setActiveTab('properties')}
            className={`py-2 px-3 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
              activeTab === 'properties'
                ? 'bg-white text-[#3E8E41] shadow-xs'
                : 'text-white/90 hover:bg-white/10'
            }`}
          >
            Houses ({properties.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('units')}
            className={`py-2 px-3 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
              activeTab === 'units'
                ? 'bg-white text-[#3E8E41] shadow-xs'
                : 'text-white/90 hover:bg-white/10'
            }`}
          >
            Units ({units.length})
          </button>
        </div>
      </MobileShellHeader>

      {/* Main Sheet / Desktop Canvas */}
      <div
        className={
          isDesktopLayout
            ? 'space-y-5'
            : 'bg-white rounded-t-[28px] -mt-5 pt-5 px-4 pb-24 min-h-[calc(100vh-150px)] space-y-4'
        }
      >
        {/* Desktop Toolbar / Mobile House Filter + Quick Add Row */}
        {isDesktopLayout ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl bg-slate-100 p-1 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('properties')}
                className={`py-1.5 px-3.5 rounded-lg text-xs font-bold cursor-pointer transition-colors whitespace-nowrap ${
                  activeTab === 'properties'
                    ? 'bg-white text-[#3E8E41] shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Houses ({properties.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('units')}
                className={`py-1.5 px-3.5 rounded-lg text-xs font-bold cursor-pointer transition-colors whitespace-nowrap ${
                  activeTab === 'units'
                    ? 'bg-white text-[#3E8E41] shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Units &amp; RR Numbers ({units.length})
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <select
                aria-label="Filter and Group by House"
                value={selectedPropertyId}
                onChange={(e) => onChangeSelectedPropertyId(e.target.value)}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 min-h-[38px]"
              >
                <option value="ALL">All Houses ({properties.length})</option>
                {properties.map((p) => (
                  <option key={p.property_id} value={p.property_id}>
                    {p.property_name}
                  </option>
                ))}
              </select>

              {!isReadOnly && (
                <>
                  <button
                    type="button"
                    onClick={openAddPropertyModal}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer min-h-[38px] shrink-0"
                  >
                    <Building2 className="w-3.5 h-3.5 text-[#489E44]" />
                    <span>+ House</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openAddUnitModal()}
                    disabled={properties.length === 0}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#489E44] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#3E8E41] disabled:opacity-50 cursor-pointer min-h-[38px] shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Unit</span>
                  </button>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <select
              aria-label="Filter and Group by House"
              value={selectedPropertyId}
              onChange={(e) => onChangeSelectedPropertyId(e.target.value)}
              className="flex-1 min-w-0 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-xs font-semibold text-[#0f172a] min-h-[40px]"
            >
              <option value="ALL">All Houses ({properties.length})</option>
              {properties.map((p) => (
                <option key={p.property_id} value={p.property_id}>
                  {p.property_name}
                </option>
              ))}
            </select>

            {!isReadOnly && (
              <button
                type="button"
                onClick={openAddPropertyModal}
                className="inline-flex items-center gap-1 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-[#0f172a] hover:bg-gray-50 cursor-pointer min-h-[40px] shrink-0"
              >
                <Building2 className="w-3.5 h-3.5 text-[#489E44]" />
                <span>+ House</span>
              </button>
            )}
          </div>
        )}

        {activeTab === 'properties' ? (
          <div
            className={
              isDesktopLayout
                ? 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4'
                : 'space-y-3.5'
            }
          >
            {visibleProperties.map((property) => {
              const propUnits = units.filter((u) => u.property_id === property.property_id);
              const occCount = propUnits.filter((u) => u.status === 'OCCUPIED').length;

              return (
                <article
                  key={property.property_id}
                  className={`rounded-2xl border ${
                    isDesktopLayout ? 'border-slate-200' : 'border-gray-100 shadow-xs'
                  } bg-white p-4 space-y-3 flex flex-col justify-between`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h2 className="text-base font-bold text-[#0f172a]">
                          {property.property_name}
                        </h2>
                        <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-[#3E8E41] font-mono">
                          {property.utility_provider}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 text-xs text-gray-500 mt-1">
                        <MapPin className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                        <span className="truncate">{property.address}</span>
                      </div>
                    </div>

                    <span className="rounded-xl bg-gray-100 px-2.5 py-1 text-[11px] font-bold text-[#0f172a] font-mono shrink-0">
                      {occCount}/{propUnits.length} Occ
                    </span>
                  </div>

                  <div className="rounded-xl bg-gray-50 px-3 py-2 space-y-1.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-gray-500 shrink-0">
                        {property.total_floors} Floors · Common EB
                      </span>
                      <div className="flex flex-wrap items-center justify-end gap-1.5 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            copyValue(property.common_eb_rr_number, `${property.property_id}-cmn`)
                          }
                          className="inline-flex items-center gap-1 font-mono font-semibold text-[#0f172a] hover:text-[#489E44] cursor-pointer"
                        >
                          <span>RR: {property.common_eb_rr_number}</span>
                          {copiedKey === `${property.property_id}-cmn` ? (
                            <Check className="w-3.5 h-3.5 text-[#489E44]" />
                          ) : (
                            <Copy className="w-3 h-3 text-gray-400" />
                          )}
                        </button>
                        {property.common_eb_account_number && (
                          <>
                            <span className="text-gray-300">|</span>
                            <button
                              type="button"
                              onClick={() =>
                                copyValue(
                                  property.common_eb_account_number || '',
                                  `${property.property_id}-cmn-acct`
                                )
                              }
                              className="inline-flex items-center gap-1 font-mono font-semibold text-[#0f172a] hover:text-[#489E44] cursor-pointer"
                            >
                              <span>Acct: {property.common_eb_account_number}</span>
                              {copiedKey === `${property.property_id}-cmn-acct` ? (
                                <Check className="w-3.5 h-3.5 text-[#489E44]" />
                              ) : (
                                <Copy className="w-3 h-3 text-gray-400" />
                              )}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    {(property.water_rr_number || property.water_rr_number2) && (
                      <div className="flex items-center justify-between gap-2 text-[11px] text-gray-500 pt-1 border-t border-gray-200/70">
                        <span>Water RR</span>
                        <span className="font-mono font-semibold text-[#0f172a]">
                          {[property.water_rr_number, property.water_rr_number2]
                            .filter(Boolean)
                            .join(' / ')}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        onChangeSelectedPropertyId(property.property_id);
                        setActiveTab('units');
                      }}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#489E44] px-3 py-2 text-xs font-semibold text-white hover:bg-[#3E8E41] cursor-pointer"
                    >
                      <Home className="w-3.5 h-3.5" />
                      <span>View {propUnits.length} Units</span>
                    </button>
                    {!isReadOnly && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditPropertyModal(property)}
                          className="inline-flex items-center justify-center gap-1 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-[#0f172a] hover:bg-gray-50 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5 text-[#489E44]" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          disabled={propUnits.length > 0}
                          onClick={() =>
                            setPendingDelete({
                              type: 'property',
                              id: property.property_id,
                              name: property.property_name,
                            })
                          }
                          title={
                            propUnits.length > 0
                              ? 'Delete child units first'
                              : 'Delete House'
                          }
                          className="inline-flex items-center justify-center rounded-xl border border-gray-200 bg-white p-2 text-gray-500 hover:text-rose-600 disabled:opacity-40 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="space-y-5">
            {visibleProperties.map((property) => {
              const propUnits = units.filter(
                (u) => u.property_id === property.property_id
              );
              const floorsMap = new Map<string, Unit[]>();
              propUnits.forEach((u) => {
                const list = floorsMap.get(u.floor) || [];
                list.push(u);
                floorsMap.set(u.floor, list);
              });
              const sortedFloors = Array.from(floorsMap.entries()).sort(
                ([a], [b]) => getFloorSortRank(a) - getFloorSortRank(b)
              );

              return (
                <section key={property.property_id} className="space-y-3">
                  <div className="flex items-center justify-between px-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <Building2 className="w-4 h-4 text-[#489E44] shrink-0" />
                      <h2 className="text-sm font-bold text-[#0f172a] truncate">
                        {property.property_name}
                      </h2>
                    </div>
                    {!isReadOnly && (
                      <button
                        type="button"
                        onClick={() => openAddUnitModal(property.property_id)}
                        className="text-xs font-bold text-[#489E44] hover:underline cursor-pointer shrink-0"
                      >
                        + Add Unit
                      </button>
                    )}
                  </div>

                  {sortedFloors.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-gray-200 p-5 text-center text-xs text-gray-500">
                      No units added to {property.property_name} yet.
                    </div>
                  ) : (
                    sortedFloors.map(([floorName, floorUnits]) => (
                      <div key={floorName} className="space-y-2.5">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-gray-400 px-1">
                          {floorName}
                        </div>

                        <div
                          className={
                            isDesktopLayout
                              ? 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4'
                              : 'space-y-2'
                          }
                        >
                        {floorUnits.map((unit) => {
                          const tenant = unit.current_tenant_id
                            ? tenants.find(
                                (t) => t.id === unit.current_tenant_id && t.is_active
                              )
                            : undefined;

                          return (
                            <article
                              key={unit.unit_id}
                              className={`relative overflow-hidden rounded-2xl border ${
                                isDesktopLayout ? 'border-slate-200' : 'border-gray-100 shadow-xs'
                              } bg-white p-4 space-y-3 flex flex-col justify-between`}
                            >
                              <div
                                className={`absolute top-3 -right-8 w-28 rotate-45 text-center text-[9px] font-extrabold tracking-wider py-0.5 text-white shadow-2xs pointer-events-none ${
                                  unit.status === 'OCCUPIED'
                                    ? 'bg-[#489E44]'
                                    : 'bg-amber-500'
                                }`}
                              >
                                {unit.status}
                              </div>

                              <div className="pr-10">
                                <div className="text-[11px] font-semibold text-gray-500">
                                  {unit.floor} · {unit.unit_type}
                                </div>
                                <h3 className="text-base font-bold text-[#0f172a]">
                                  {getUnitDisplayName(unit, tenants)}
                                </h3>
                                {tenant ? (
                                  <div className="text-xs text-[#3E8E41] font-semibold mt-0.5 flex items-center gap-1">
                                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                    <span>
                                      {getUnitOriginalName(unit)} · {tenant.lease_type}
                                    </span>
                                  </div>
                                ) : (
                                  <div className="text-[11px] text-amber-700 font-medium mt-0.5">
                                    Vacant · Ready to onboard
                                  </div>
                                )}
                              </div>

                              <div className="rounded-xl bg-gray-50 p-3 space-y-1.5 text-xs">
                                <div className="flex items-start justify-between gap-2">
                                  <span className="text-gray-500 shrink-0">
                                    EB ({property.utility_provider})
                                  </span>
                                  <div className="flex flex-wrap items-center justify-end gap-1.5 text-right">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        copyValue(unit.eb_rr_number, `${unit.unit_id}-eb`)
                                      }
                                      className="inline-flex items-center gap-1 font-mono font-semibold text-[#0f172a] hover:text-[#489E44] cursor-pointer"
                                    >
                                      <span>RR No: {unit.eb_rr_number}</span>
                                      {copiedKey === `${unit.unit_id}-eb` ? (
                                        <Check className="w-3.5 h-3.5 text-[#489E44]" />
                                      ) : (
                                        <Copy className="w-3 h-3 text-gray-400" />
                                      )}
                                    </button>
                                    {unit.eb_account_number && (
                                      <>
                                        <span className="text-gray-300">|</span>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            copyValue(
                                              unit.eb_account_number || '',
                                              `${unit.unit_id}-eb-acct`
                                            )
                                          }
                                          className="inline-flex items-center gap-1 font-mono font-semibold text-[#0f172a] hover:text-[#489E44] cursor-pointer"
                                        >
                                          <span>Acct ID: {unit.eb_account_number}</span>
                                          {copiedKey === `${unit.unit_id}-eb-acct` ? (
                                            <Check className="w-3.5 h-3.5 text-[#489E44]" />
                                          ) : (
                                            <Copy className="w-3 h-3 text-gray-400" />
                                          )}
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-gray-500">Water RR #1</span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      copyValue(
                                        unit.water_rr_number,
                                        `${unit.unit_id}-w1`
                                      )
                                    }
                                    className="inline-flex items-center gap-1 font-mono font-semibold text-[#0f172a] hover:text-[#489E44] cursor-pointer"
                                  >
                                    <span>{unit.water_rr_number}</span>
                                    {copiedKey === `${unit.unit_id}-w1` ? (
                                      <Check className="w-3.5 h-3.5 text-[#489E44]" />
                                    ) : (
                                      <Copy className="w-3 h-3 text-gray-400" />
                                    )}
                                  </button>
                                </div>

                                {unit.water_rr_number2 && (
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-gray-500">Water RR #2</span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        copyValue(
                                          unit.water_rr_number2!,
                                          `${unit.unit_id}-w2`
                                        )
                                      }
                                      className="inline-flex items-center gap-1 font-mono font-semibold text-[#0f172a] hover:text-[#489E44] cursor-pointer"
                                    >
                                      <span>{unit.water_rr_number2}</span>
                                      {copiedKey === `${unit.unit_id}-w2` ? (
                                        <Check className="w-3.5 h-3.5 text-[#489E44]" />
                                      ) : (
                                        <Copy className="w-3 h-3 text-gray-400" />
                                      )}
                                    </button>
                                  </div>
                                )}
                              </div>

                              {!isReadOnly && (
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => openEditUnitModal(unit)}
                                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-[#0f172a] hover:bg-gray-50 cursor-pointer"
                                  >
                                    <Edit3 className="w-3.5 h-3.5 text-[#489E44]" />
                                    <span>Edit Unit</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={unit.status === 'OCCUPIED'}
                                    onClick={() =>
                                      setPendingDelete({
                                        type: 'unit',
                                        id: unit.unit_id,
                                        name: `${property.property_name} — ${getUnitOriginalName(unit)}`,
                                      })
                                    }
                                    className="inline-flex items-center justify-center rounded-xl border border-gray-200 bg-white p-2 text-gray-500 hover:text-rose-600 disabled:opacity-40 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}
                            </article>
                          );
                        })}
                        </div>
                      </div>
                    ))
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal 1: Add / Edit House (Parent Property) */}
      {showPropertyModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/55 backdrop-blur-xs p-2 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-[95vw] max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-gray-200 bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <h3 className="text-base font-bold text-[#0f172a]">
                {editingPropertyId ? 'Edit House (Property)' : 'Add New House (Property)'}
              </h3>
              <button
                type="button"
                onClick={() => setShowPropertyModal(false)}
                className="p-2 rounded-lg text-gray-400 hover:bg-gray-100 cursor-pointer"
                aria-label="Close house form"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handlePropertySubmit} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Property / House Name *
                </label>
                <input
                  type="text"
                  required
                  value={propertyName}
                  onChange={(e) => setPropertyName(e.target.value)}
                  placeholder="e.g., BglrNewHouse"
                  className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm text-[#0f172a] min-h-[42px]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Address
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Street, Area, City, PIN"
                  className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm text-[#0f172a] min-h-[42px]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Total Floors *
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={25}
                    required
                    value={totalFloors}
                    onChange={(e) => setTotalFloors(e.target.value)}
                    className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono text-[#0f172a] min-h-[42px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Utility Board *
                  </label>
                  <select
                    value={utilityProvider}
                    onChange={(e) =>
                      setUtilityProvider(e.target.value as UtilityProvider)
                    }
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-[#0f172a] min-h-[42px]"
                  >
                    <option value="BESCOM">BESCOM</option>
                    <option value="TNEB">TNEB</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Common EB RR *
                  </label>
                  <input
                    type="text"
                    required
                    value={commonEbRrNumber}
                    onChange={(e) => setCommonEbRrNumber(e.target.value)}
                    placeholder="e.g., E4EH-88200-CMN"
                    className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono text-[#0f172a] min-h-[42px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Common EB Account ID
                  </label>
                  <input
                    type="text"
                    value={commonEbAccountNumber}
                    onChange={(e) => setCommonEbAccountNumber(e.target.value)}
                    placeholder="KEB Account ID (Optional)"
                    className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono text-[#0f172a] min-h-[42px]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Water RR #1 (Optional)
                  </label>
                  <input
                    type="text"
                    value={houseWaterRrNumber}
                    onChange={(e) => setHouseWaterRrNumber(e.target.value)}
                    placeholder="e.g., BW-10400"
                    className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono text-[#0f172a] min-h-[42px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Water RR #2 (Optional)
                  </label>
                  <input
                    type="text"
                    value={houseWaterRrNumber2}
                    onChange={(e) => setHouseWaterRrNumber2(e.target.value)}
                    placeholder="Optional"
                    className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono text-[#0f172a] min-h-[42px]"
                  />
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2 text-[11px] text-slate-600">
                <span className="font-semibold text-slate-700">Configured Floors:</span>{' '}
                {Array.from(
                  { length: Math.max(1, Math.min(25, Math.round(Number(totalFloors) || 1))) },
                  (_, i) => formatFloorLabel(i)
                ).join(', ')}
              </div>

              {propertyFormError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                  {safeUiText(propertyFormError)}
                </div>
              )}

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  disabled={isSavingProperty}
                  onClick={() => setShowPropertyModal(false)}
                  className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 cursor-pointer min-h-[40px] disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingProperty}
                  className="rounded-xl bg-[#489E44] px-5 py-2 text-xs font-semibold text-white hover:bg-[#3E8E41] cursor-pointer min-h-[40px] disabled:opacity-60"
                >
                  {isSavingProperty
                    ? 'Saving...'
                    : editingPropertyId
                      ? 'Save Changes'
                      : 'Create House'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Add / Edit Child Unit under a House */}
      {showUnitModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/55 backdrop-blur-xs p-2 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-[95vw] max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-gray-200 bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <h3 className="text-base font-bold text-[#0f172a]">
                {editingUnitId ? 'Edit Unit' : 'Add Unit under House'}
              </h3>
              <button
                type="button"
                onClick={() => setShowUnitModal(false)}
                className="p-2 rounded-lg text-gray-400 hover:bg-gray-100 cursor-pointer"
                aria-label="Close unit form"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleUnitSubmit} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Parent House (Property) *
                </label>
                <select
                  value={parentPropertyId}
                  onChange={(e) => {
                    const nextPropId = e.target.value;
                    setParentPropertyId(nextPropId);
                    const nextHouse = properties.find((p) => p.property_id === nextPropId);
                    const nextFloorOpts = getHouseFloorOptions(nextHouse);
                    if (!editingUnitId || !nextFloorOpts.includes(floor)) {
                      setFloor(nextFloorOpts[0] || 'Ground Floor');
                    }
                  }}
                  className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-semibold text-[#0f172a] min-h-[42px]"
                >
                  {properties.map((p) => (
                    <option key={p.property_id} value={p.property_id}>
                      {p.property_name} ({p.utility_provider})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Unit Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={unitName}
                    onChange={(e) => setUnitName(e.target.value)}
                    placeholder="e.g., Unit 1 or GF-2BHK"
                    className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm text-[#0f172a] min-h-[42px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Unit Type *
                  </label>
                  <select
                    value={unitType}
                    onChange={(e) => setUnitType(e.target.value)}
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-[#0f172a] min-h-[42px]"
                  >
                    <option value="2BHK">2BHK</option>
                    <option value="1BHK">1BHK</option>
                    <option value="1RK">1RK</option>
                    <option value="3BHK">3BHK</option>
                    <option value="Studio">Studio</option>
                    <option value="Shop">Shop / Commercial</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Floor *
                  </label>
                  <select
                    required
                    value={floor}
                    onChange={(e) => setFloor(e.target.value)}
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-[#0f172a] min-h-[42px]"
                  >
                    {availableFloorsForSelectedHouse.map((fl) => (
                      <option key={fl} value={fl}>
                        {fl}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Tenancy Status
                  </label>
                  <select
                    value={status}
                    disabled
                    aria-readonly="true"
                    className="w-full rounded-xl border border-gray-200 bg-gray-100 px-3 py-2 text-sm font-semibold text-gray-600 min-h-[42px] cursor-not-allowed"
                  >
                    <option value="VACANT">VACANT</option>
                    <option value="OCCUPIED">OCCUPIED</option>
                  </select>
                </div>
              </div>

              <p className="text-[11px] text-gray-500 -mt-1">
                Tenancy Status defaults to VACANT and updates automatically when a tenant is onboarded or moved out.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Unit EB RR Number *
                  </label>
                  <input
                    type="text"
                    required
                    value={ebRrNumber}
                    onChange={(e) => setEbRrNumber(e.target.value)}
                    placeholder="e.g., E4EH-88219"
                    className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono text-[#0f172a] min-h-[42px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    EB Account Number
                  </label>
                  <input
                    type="text"
                    value={ebAccountNumber}
                    onChange={(e) => setEbAccountNumber(e.target.value)}
                    placeholder="Enter BESCOM/EB Account ID"
                    className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono text-[#0f172a] min-h-[42px]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Water RR #1 *
                  </label>
                  <input
                    type="text"
                    required
                    value={waterRrNumber}
                    onChange={(e) => setWaterRrNumber(e.target.value)}
                    placeholder="BW-10489-A"
                    className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono text-[#0f172a] min-h-[42px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Water RR #2
                  </label>
                  <input
                    type="text"
                    value={waterRrNumber2}
                    onChange={(e) => setWaterRrNumber2(e.target.value)}
                    placeholder="Optional"
                    className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono text-[#0f172a] min-h-[42px]"
                  />
                </div>
              </div>

              {unitFormError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                  {safeUiText(unitFormError)}
                </div>
              )}

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  disabled={isSavingUnit}
                  onClick={() => setShowUnitModal(false)}
                  className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 cursor-pointer min-h-[40px] disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingUnit}
                  className="rounded-xl bg-[#489E44] px-5 py-2 text-xs font-semibold text-white hover:bg-[#3E8E41] cursor-pointer min-h-[40px] disabled:opacity-60"
                >
                  {isSavingUnit
                    ? 'Saving...'
                    : editingUnitId
                      ? 'Save Changes'
                      : 'Add Unit'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {pendingDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/55 backdrop-blur-xs p-2 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-[95vw] max-w-md rounded-2xl border border-gray-200 bg-white p-5 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-[#0f172a]">
              Confirm {pendingDelete.type === 'property' ? 'House' : 'Unit'} Deletion
            </h3>
            <p className="text-xs text-gray-600 leading-relaxed">
              Permanently remove <strong className="text-[#0f172a]">{pendingDelete.name}</strong>?
            </p>
            {deleteError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                {safeUiText(deleteError)}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => {
                  setDeleteError(null);
                  setPendingDelete(null);
                }}
                className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={async () => {
                  setDeleteError(null);
                  setIsDeleting(true);
                  try {
                    const ok =
                      pendingDelete.type === 'property'
                        ? await onDeleteProperty(pendingDelete.id)
                        : await onDeleteUnit(pendingDelete.id);
                    if (ok === false) {
                      setDeleteError(
                        'Failed deleting from Supabase. Ensure no linked records remain and try again.'
                      );
                      return;
                    }
                    setPendingDelete(null);
                  } finally {
                    setIsDeleting(false);
                  }
                }}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer disabled:opacity-60"
              >
                {isDeleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
