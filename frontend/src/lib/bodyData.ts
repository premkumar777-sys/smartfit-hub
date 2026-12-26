import { supabase } from "@/integrations/supabase/client";
import { Account, readForAccount, writeForAccount } from "@/lib/accountStorage";

const MEASUREMENTS_KEY = "smartfit_measurements_v1";
const GOAL_KEY = "smartfit_goals_v1";

export interface BodyMeasurements {
  id?: string;
  date: string;
  chest?: number;
  waist?: number;
  hips?: number;
  arms?: number;
  thighs?: number;
  synced?: boolean;
}

export interface GoalData {
  id?: string;
  targetWeight: number;
  targetDate: string;
  startWeight: number;
  startDate: string;
  synced?: boolean;
}

const oldestMeasurement = (list: BodyMeasurements[]) => list[list.length - 1]?.date;

const readMeasurements = (account: Account | null) =>
  readForAccount<BodyMeasurements[]>(MEASUREMENTS_KEY, account, oldestMeasurement) ?? [];

async function uploadMeasurement(entry: BodyMeasurements, userId: string): Promise<boolean> {
  const { error } = await supabase.from("body_measurements").upsert(
    {
      id: entry.id,
      user_id: userId,
      recorded_on: entry.date,
      chest_cm: entry.chest || null,
      waist_cm: entry.waist || null,
      hips_cm: entry.hips || null,
      arms_cm: entry.arms || null,
      thighs_cm: entry.thighs || null,
    },
    { onConflict: "id", ignoreDuplicates: true }
  );
  if (error) console.error("Could not upload a measurement:", error.message);
  return !error;
}

/** Newest first. Entries only this device has are uploaded, never dropped. */
export async function loadMeasurements(account: Account | null): Promise<BodyMeasurements[]> {
  const local = readMeasurements(account).map((entry) => ({ ...entry, id: entry.id ?? crypto.randomUUID() }));
  if (!account) return local;
  // Keep the new ids, so trying again cannot create a second copy
  writeForAccount(MEASUREMENTS_KEY, account, local);

  const { data, error } = await supabase
    .from("body_measurements")
    .select("*")
    .eq("user_id", account.id)
    .order("recorded_on", { ascending: false });
  if (error) {
    console.error("Could not load measurements:", error.message);
    return local;
  }

  const saved: BodyMeasurements[] = data.map((row: any) => ({
    id: row.id,
    date: row.recorded_on,
    chest: row.chest_cm ?? undefined,
    waist: row.waist_cm ?? undefined,
    hips: row.hips_cm ?? undefined,
    arms: row.arms_cm ?? undefined,
    thighs: row.thighs_cm ?? undefined,
    synced: true,
  }));
  const savedIds = new Set(saved.map((entry) => entry.id));
  const retried = await Promise.all(
    local
      .filter((entry) => !entry.synced && !savedIds.has(entry.id))
      .map(async (entry) => ({ ...entry, synced: await uploadMeasurement(entry, account.id) }))
  );

  const all = [...retried, ...saved].sort((a, b) => b.date.localeCompare(a.date));
  writeForAccount(MEASUREMENTS_KEY, account, all);
  return all;
}

export async function saveMeasurement(account: Account | null, data: BodyMeasurements): Promise<BodyMeasurements[]> {
  const entry: BodyMeasurements = { ...data, id: crypto.randomUUID(), synced: false };
  writeForAccount(MEASUREMENTS_KEY, account, [entry, ...readMeasurements(account)]);
  if (account && (await uploadMeasurement(entry, account.id))) {
    entry.synced = true;
    const list = readMeasurements(account).map((item) => (item.id === entry.id ? entry : item));
    writeForAccount(MEASUREMENTS_KEY, account, list);
  }
  return readMeasurements(account);
}

async function uploadGoal(goal: GoalData, userId: string): Promise<boolean> {
  const { error } = await supabase.from("fitness_goals").upsert(
    {
      id: goal.id,
      user_id: userId,
      goal_type: "weight",
      title: `Reach ${goal.targetWeight} kg`,
      start_value: goal.startWeight,
      target_value: goal.targetWeight,
      unit: "kg",
      start_date: goal.startDate,
      target_date: goal.targetDate,
      status: "active",
    },
    { onConflict: "id", ignoreDuplicates: true }
  );
  if (error) {
    console.error("Could not upload the goal:", error.message);
    return false;
  }
  // Earlier goals stay as history
  await supabase
    .from("fitness_goals")
    .update({ status: "cancelled" })
    .eq("user_id", userId)
    .eq("goal_type", "weight")
    .eq("status", "active")
    .neq("id", goal.id);
  return true;
}

export async function loadGoal(account: Account | null): Promise<GoalData | null> {
  const local = readForAccount<GoalData | null>(GOAL_KEY, account, (goal) => goal?.startDate);
  if (!account) return local;

  if (local && !local.synced) {
    const goal = { ...local, id: local.id ?? crypto.randomUUID() };
    writeForAccount(GOAL_KEY, account, goal);
    goal.synced = await uploadGoal(goal, account.id);
    writeForAccount(GOAL_KEY, account, goal);
    return goal;
  }

  const { data, error } = await supabase
    .from("fitness_goals")
    .select("*")
    .eq("user_id", account.id)
    .eq("goal_type", "weight")
    .eq("status", "active")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("Could not load the goal:", error.message);
    return local;
  }

  const goal: GoalData | null = data && {
    id: data.id,
    targetWeight: Number(data.target_value),
    targetDate: data.target_date,
    startWeight: Number(data.start_value),
    startDate: data.start_date,
    synced: true,
  };
  writeForAccount(GOAL_KEY, account, goal);
  return goal;
}

export async function saveGoal(account: Account | null, data: GoalData): Promise<void> {
  const goal: GoalData = { ...data, id: crypto.randomUUID(), synced: false };
  writeForAccount(GOAL_KEY, account, goal);
  if (account && (await uploadGoal(goal, account.id))) {
    writeForAccount(GOAL_KEY, account, { ...goal, synced: true });
  }
}

/** For "Reset all data", after the user has confirmed it. */
export async function deleteBodyData(account: Account | null): Promise<void> {
  if (account) {
    for (const table of ["body_measurements", "fitness_goals"]) {
      const { error } = await supabase.from(table).delete().eq("user_id", account.id);
      if (error) throw error;
    }
  }
  writeForAccount(MEASUREMENTS_KEY, account, []);
  writeForAccount(GOAL_KEY, account, null);
}
