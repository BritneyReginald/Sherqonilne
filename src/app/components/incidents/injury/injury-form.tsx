import { useState } from "react";
import { FirstAidSection } from "./first-aid-section";
import { InjuryType, FirstAidEntry } from "./types";
import { EmployeeOption } from "../../../../api/employees";
import {
  FirstAiderIdentity,
  FirstAiderLoginGate,
} from "./first-aider-login-gate";
import {
  pick,
  toDateInput,
  toInjuryFormInitial,
  toTimeInput,
} from "../form-helpers";

interface SiteOption {
  id: string;
  name: string;
}

interface InjuryFormProps {
  onSubmit: (data: any) => void;
  /** Used in Edit mode to return to the registry. */
  onBack?: () => void;
  incidentType: string;
  incidentNumber: string;
  employees: EmployeeOption[];
  sites: SiteOption[];
  /** Client portal: the site is fixed server-side, so don't ask for it. */
  hideSite?: boolean;
  /** Pass the existing record to open the form in Edit mode. */
  initialData?: any;
}

const blankEntry = (): FirstAidEntry => ({
  id: crypto.randomUUID(),

  employeeId: "",
  date: "",
  time: "",

  employeeName: "",
  employeeNumber: "",

  injury: "",
  treatment: "",
  comments: "",

  firstAider: "",

  furtherMedicalAttention: false,

  status: "draft",
});

const isFirstAidRecord = (r: any) =>
  String(pick(r, "injuryType", "injury_type") ?? "")
    .toLowerCase()
    .replace(/[_-]/g, "") === "firstaid";

export function InjuryForm({
  onSubmit,
  onBack,
  incidentType,
  incidentNumber,
  employees,
  sites,
  hideSite,
  initialData,
}: InjuryFormProps) {
  const isEditing = !!initialData;

  // In Edit mode jump straight to the right step for this record.
  const [step, setStep] = useState<InjuryType>(
    initialData
      ? isFirstAidRecord(initialData)
        ? "firstAid"
        : "hospital"
      : null,
  );
  const [firstAiderAuth, setFirstAiderAuth] =
    useState<FirstAiderIdentity | null>(null);

  // Shared site for a First Aid log (the log itself isn't per-entry
  // located; the entries within it are for the same site/shift).
  const [firstAidSite, setFirstAidSite] = useState(initialData?.site ?? "");

  // form state (for hospital case)
  const [form, setForm] = useState(
    initialData && !isFirstAidRecord(initialData)
      ? toInjuryFormInitial(initialData)
      : {
          division: "",
          site: "",
          date: "",
          time: "",
          employeeId: "",
          employeeName: "",
          employeeNumber: "",
          supervisor: "",
          description: "",
          bodyPart: "",
          otherBodyPart: "",
          effect: "",
          disablement: "",
        },
  );

  const [entries, setEntries] = useState<FirstAidEntry[]>(
    initialData?.firstAidEntries?.length
      ? initialData.firstAidEntries.map((e: any) => ({
          ...e,
          date: toDateInput(e.date),
          time: toTimeInput(e.time),
        }))
      : [blankEntry()],
  );

  const handleChange = (field: string, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  // Picking an employee pulls in their supervisor, but the field
  // stays editable so it can be corrected or typed manually.
  const handleEmployeeSelect = (id: string) => {
    const selected = employees.find((emp) => emp.id === id);
    setForm((prev) => ({
      ...prev,
      employeeId: id,
      employeeName: selected?.fullName || "",
      employeeNumber: selected?.employeeNumber || "",
      supervisor: selected?.reportingManager || "",
    }));
  };

  const handleTableChange = (
    index: number,
    field: keyof FirstAidEntry,
    value: any,
  ) => {
    setEntries((prevEntries) => {
      const updated = [...prevEntries];

      if (!updated[index]) return prevEntries;

      updated[index] = {
        ...updated[index],
        [field]: value,
      };

      return updated;
    });
  };

  const handleFirstAiderSign = (index: number, signatureDataUrl: string) => {
    if (!firstAiderAuth) return;

    const displayName =
      [firstAiderAuth.fullName, firstAiderAuth.surname]
        .filter(Boolean)
        .join(" ")
        .trim() || firstAiderAuth.email;

    const signatureRecord = {
      signedBy: displayName,
      signedAt: new Date().toISOString(),
      signature: signatureDataUrl,
      profileId: String(firstAiderAuth.id),
      role: "first_aider",
    };

    setEntries((prevEntries) => {
      const updated = [...prevEntries];

      if (!updated[index]) return prevEntries;

      updated[index] = {
        ...updated[index],
        firstAider: displayName,
        firstAiderSignature: signatureRecord,
        status: "AWAITING_SAFETY",
      };

      return updated;
    });
  };

  const addRow = () => {
    setEntries([...entries, blankEntry()]);
  };

  const removeRow = (index: number) => {
    const updated = entries.filter((_, i) => i !== index);
    setEntries(updated);
  };

  // Back from a step: in Edit mode go back to the registry, otherwise
  // return to the injury-type chooser.
  const leaveStep = () => {
    if (isEditing) onBack?.();
    else setStep(null);
  };

  const siteMissingFromList =
    !!form.site && !sites.some((s) => s.name === form.site);

  // ================= STEP 1: SELECTION =================
  if (!step) {
    return (
      <div className="bg-white p-6 rounded-xl shadow">
        <h2 className="text-lg font-semibold mb-4 text-gray-600">
          Select Injury Type
        </h2>

        <div className="flex gap-4">
          <button
            onClick={() => setStep("firstAid")}
            className="bg-blue-600 text-white px-4 py-2 rounded"
          >
            First Aid Case Dressing
          </button>

          <button
            onClick={() => setStep("hospital")}
            className="bg-red-600 text-white px-4 py-2 rounded"
          >
            Injured Sent to Hospital
          </button>
        </div>
      </div>
    );
  }

  // ================= STEP 2a: FIRST AID — LOGIN GATE =================
  if (step === "firstAid" && !firstAiderAuth) {
    return (
      <FirstAiderLoginGate
        onSuccess={setFirstAiderAuth}
        onCancel={leaveStep}
      />
    );
  }

  // ================= STEP 2b: FIRST AID — FORM =================
  if (step === "firstAid") {
    return (
      <FirstAidSection
        entries={entries}
        employees={employees}
        site={firstAidSite}
        sites={sites}
        hideSite={hideSite}
        firstAider={firstAiderAuth!}
        onSiteChange={setFirstAidSite}
        handleTableChange={handleTableChange}
        handleFirstAiderSign={handleFirstAiderSign}
        removeRow={removeRow}
        addRow={addRow}
        onBack={leaveStep}
        onSubmit={() =>
          onSubmit({
            type: "firstAid",
            incidentNumber,
            site: firstAidSite,
            entries,
          })
        }
      />
    );
  }

  // ================= STEP 3: HOSPITAL FORM =================
  return (
    <div className="space-y-6">
      {/* BASIC INFO (same as incident form) */}
      <div className="bg-white rounded-xl shadow p-6 grid grid-cols-2 gap-4 text-gray-700">
        <div>
          <label className="text-sm text-gray-600">Division:</label>
          <input
            placeholder="Division"
            value={form.division}
            onChange={(e) => handleChange("division", e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        {!hideSite && (
          <div>
            <label className="text-sm text-gray-600">Site:</label>
            <select
              value={form.site}
              onChange={(e) => handleChange("site", e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-gray-900"
            >
              <option value="">Select Site</option>
              {siteMissingFromList && (
                <option value={form.site}>{form.site}</option>
              )}
              {sites.map((s) => (
                <option key={s.id} value={s.name}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="text-sm text-gray-600">Date Of Incident:</label>
          <input
            type="date"
            value={form.date}
            onChange={(e) => handleChange("date", e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div>
          <label className="text-sm text-gray-600">Time Of Incident:</label>
          <input
            type="time"
            value={form.time}
            onChange={(e) => handleChange("time", e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div>
          <label className="text-sm text-gray-600">
            Incident Classification:
          </label>
          <input
            value={incidentType}
            readOnly
            className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-gray-100 text-gray-700"
          />
        </div>

        <div>
          <label className="text-sm text-gray-600">Incident Number:</label>
          <input
            value={incidentNumber}
            readOnly
            className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-gray-100 text-gray-700"
          />
        </div>

        <div>
          <label className="text-sm text-gray-600">
            Employee Involved Name:
          </label>
          <select
            value={form.employeeId}
            onChange={(e) => handleEmployeeSelect(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-gray-900"
          >
            <option value="">Select Employee</option>
            {employees.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.fullName}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="text-sm text-gray-600">Employee Co. No.</label>
          <input
            value={form.employeeNumber}
            readOnly
            className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-gray-100 text-gray-700"
          />
        </div>

        <div>
          <label className="text-sm text-gray-600">Supervisor</label>
          <input
            value={form.supervisor}
            onChange={(e) => handleChange("supervisor", e.target.value)}
            placeholder="Auto-filled from employee — you can edit"
            className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
      </div>

      {/* DESCRIPTION */}
      <div className="bg-white rounded-xl shadow p-6">
        <h2 className="font-semibold mb-2 text-gray-700">
          Detail Description of Injury
        </h2>

        <textarea
          value={form.description}
          onChange={(e) => handleChange("description", e.target.value)}
          className="w-full h-32 px-3 py-2 border border-gray-300 rounded-lg bg-white text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>

      {/* INJURY TABLE FIELDS */}
      <div className="bg-white rounded-xl shadow p-6 grid gap-4 text-gray-700">
        <label className="text-md text-gray-600">Body Part Injured:</label>
        <select
          value={form.bodyPart}
          onChange={(e) => {
            handleChange("bodyPart", e.target.value);

            if (e.target.value !== "Other") {
              handleChange("otherBodyPart", "");
            }
          }}
          className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-gray-900"
        >
          <option value="">Select injured part</option>
          <option>Other</option>
          <option>Head or Neck</option>
          <option>Eye</option>
          <option>Trunk</option>
          <option>Finger</option>
          <option>Hand</option>
          <option>Torso</option>
          <option>Arm</option>
          <option>Foot</option>
          <option>Leg</option>
          <option>Internal</option>
          <option>Multiple</option>
        </select>
        {form.bodyPart === "Other" && (
          <input
            placeholder="Specify body part"
            value={form.otherBodyPart}
            onChange={(e) => handleChange("otherBodyPart", e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 rounded-lg"
          />
        )}

        <label className="text-sm text-gray-600">Effect On Person:</label>
        <select
          value={form.effect}
          onChange={(e) => handleChange("effect", e.target.value)}
          className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-gray-900"
        >
          <option value="">Select effect</option>
          <option>Cuts and Lacerations</option>
          <option>Sprains or Strains</option>
          <option>Contusion or Wounds</option>
          <option>Fractures</option>
          <option>Burns</option>
          <option>Amputation</option>
          <option>Repetitive Strain Injuries</option>
          <option>Electric Shock</option>
          <option>Asphyxiation</option>
          <option>Unconsciousness</option>
          <option>Poisoning</option>
          <option>Occupational Disease</option>
        </select>

        <label className="text-sm text-gray-600">
          Expected Period of Disablement:
        </label>
        <select
          value={form.disablement}
          onChange={(e) => handleChange("disablement", e.target.value)}
          className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-gray-900"
        >
          <option value="">Select Period of Disablement</option>
          <option>0–13 Days</option>
          <option>{">"}4–16 Weeks</option>
          <option>{">"}16–52 Weeks</option>
          <option>{">"}52 weeks or permanent disablement</option>
          <option>Killed</option>
        </select>
      </div>

      {/* ACTIONS */}
      <div className="flex gap-4">
        <button
          onClick={leaveStep}
          className="bg-gray-500 text-white px-4 py-2 rounded"
        >
          Back
        </button>

        <button
          onClick={() =>
            onSubmit({
              ...form,
              type: "injury",
              incidentNumber,
            })
          }
          className="bg-blue-600 text-white px-4 py-2 rounded"
        >
          {isEditing ? "Save Changes" : "Save Injury"}
        </button>
      </div>
    </div>
  );
}