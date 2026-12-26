import { useEffect, useCallback } from "react";
import { create } from "zustand";
import { supabase } from "@/integrations/supabase/client";

// Types
export type AchievementId =
    | "first-workout"
    | "streak-3"
    | "streak-7"
    | "streak-30"
    | "workout-10"
    | "workout-50"
    | "workout-100"
    | "early-bird"
    | "night-owl"
    | "social-share"
    | "cardio-king"
    | "perfect-form"
    | "chat-starter"
    | "progress-logger";

export type GamificationData = {
    xp: number;
    totalWorkouts: number;
    currentStreak: number;
    longestStreak: number;
    workoutDaysThisWeek: number;
    lastActivityDate: string | null;
    unlockedAchievements: AchievementId[];
    chatSessions: number;
    progressLogs: number;
    lastProgressLogDate: string | null;
    lastWorkoutDate: string | null;
    lastCheckInDate: string | null;
    lastDietLogDate: string | null;
};

// Progress is stored per account. The old key was shared by every account on the device.
const LEGACY_STORAGE_KEY = "smartfit-gamification";
const storageKey = (userId: string | null) => `${LEGACY_STORAGE_KEY}:${userId ?? "guest"}`;

const defaultData: GamificationData = {
    xp: 0,
    totalWorkouts: 0,
    currentStreak: 0,
    longestStreak: 0,
    workoutDaysThisWeek: 0,
    lastActivityDate: null,
    unlockedAchievements: [],
    chatSessions: 0,
    progressLogs: 0,
    lastProgressLogDate: null,
    lastWorkoutDate: null,
    lastCheckInDate: null,
    lastDietLogDate: null,
};

// XP rewards for different actions
export const XP_REWARDS = {
    WORKOUT_GENERATED: 75,
    WORKOUT_COMPLETED: 100,
    CHAT_SESSION: 15,
    PROGRESS_LOG: 25,
    DAILY_LOGIN: 10,
    TRAINER_WORKOUT: 50,
    GYM_CHECK_IN: 30,
    DIET_LOG: 20,
    STREAK_BONUS: 5, // per day of streak
} as const;

// Achievement definitions
export const ACHIEVEMENTS = [
    { id: "first-workout" as AchievementId, name: "First Steps", description: "Complete your first workout", xpReward: 50, category: "workout", rarity: "common" },
    { id: "streak-3" as AchievementId, name: "On Fire", description: "Maintain a 3-day streak", xpReward: 100, category: "streak", rarity: "common" },
    { id: "streak-7" as AchievementId, name: "Week Warrior", description: "Maintain a 7-day streak", xpReward: 250, category: "streak", rarity: "rare" },
    { id: "streak-30" as AchievementId, name: "Monthly Master", description: "Maintain a 30-day streak", xpReward: 1000, category: "streak", rarity: "legendary" },
    { id: "workout-10" as AchievementId, name: "Getting Serious", description: "Complete 10 workouts", xpReward: 200, category: "milestone", rarity: "common" },
    { id: "workout-50" as AchievementId, name: "Dedicated", description: "Complete 50 workouts", xpReward: 500, category: "milestone", rarity: "rare" },
    { id: "workout-100" as AchievementId, name: "Century Club", description: "Complete 100 workouts", xpReward: 1000, category: "milestone", rarity: "epic" },
    { id: "chat-starter" as AchievementId, name: "Chat Starter", description: "Have 5 AI trainer sessions", xpReward: 75, category: "social", rarity: "common" },
    { id: "progress-logger" as AchievementId, name: "Progress Logger", description: "Log your progress 5 times", xpReward: 100, category: "milestone", rarity: "common" },
] as const;

// Helper functions
export const getLevelFromXP = (xp: number): number => Math.floor(xp / 300) + 1;
export const getXPForNextLevel = (level: number): number => level * 300;
export const getXPProgress = (xp: number): number => {
    const currentLevel = getLevelFromXP(xp);
    const xpForCurrentLevel = (currentLevel - 1) * 300;
    const xpForNextLevel = currentLevel * 300;
    return ((xp - xpForCurrentLevel) / (xpForNextLevel - xpForCurrentLevel)) * 100;
};

type GamificationStore = {
    data: GamificationData;
    isLoaded: boolean;
    userId: string | null;
    // False when the saved profile could not be read, so we never overwrite it with defaults
    canSync: boolean;
};

// One store for the whole app, so every component shows and saves the same progress.
const useStore = create<GamificationStore>(() => ({
    data: defaultData,
    isLoaded: false,
    userId: null,
    canSync: false,
}));

const setData = (update: GamificationData | ((prev: GamificationData) => GamificationData)) => {
    useStore.setState((state) => ({
        data: typeof update === "function" ? update(state.data) : update,
    }));
};

function readStored(key: string): Partial<GamificationData> | null {
    try {
        const stored = localStorage.getItem(key);
        return stored ? JSON.parse(stored) : null;
    } catch (e) {
        console.error("Error parsing stored gamification data", e);
        return null;
    }
}

// Check for new achievements to unlock
function checkAchievements(updatedData: GamificationData): AchievementId[] {
    const newlyUnlocked: AchievementId[] = [];

    // Check workout milestones
    if (updatedData.totalWorkouts >= 1 && !updatedData.unlockedAchievements.includes("first-workout")) {
        newlyUnlocked.push("first-workout");
    }
    if (updatedData.totalWorkouts >= 10 && !updatedData.unlockedAchievements.includes("workout-10")) {
        newlyUnlocked.push("workout-10");
    }
    if (updatedData.totalWorkouts >= 50 && !updatedData.unlockedAchievements.includes("workout-50")) {
        newlyUnlocked.push("workout-50");
    }
    if (updatedData.totalWorkouts >= 100 && !updatedData.unlockedAchievements.includes("workout-100")) {
        newlyUnlocked.push("workout-100");
    }

    // Check streak milestones
    if (updatedData.currentStreak >= 3 && !updatedData.unlockedAchievements.includes("streak-3")) {
        newlyUnlocked.push("streak-3");
    }
    if (updatedData.currentStreak >= 7 && !updatedData.unlockedAchievements.includes("streak-7")) {
        newlyUnlocked.push("streak-7");
    }
    if (updatedData.currentStreak >= 30 && !updatedData.unlockedAchievements.includes("streak-30")) {
        newlyUnlocked.push("streak-30");
    }

    // Check chat sessions
    if (updatedData.chatSessions >= 5 && !updatedData.unlockedAchievements.includes("chat-starter")) {
        newlyUnlocked.push("chat-starter");
    }

    // Check progress logs
    if (updatedData.progressLogs >= 5 && !updatedData.unlockedAchievements.includes("progress-logger")) {
        newlyUnlocked.push("progress-logger");
    }

    return newlyUnlocked;
}

// Adds any newly earned achievements and their XP
function withAchievements(data: GamificationData): GamificationData {
    const earned = checkAchievements(data);
    if (!earned.length) return data;
    const bonus = earned.reduce((sum, id) => sum + (ACHIEVEMENTS.find(a => a.id === id)?.xpReward || 0), 0);
    return {
        ...data,
        xp: data.xp + bonus,
        unlockedAchievements: [...data.unlockedAchievements, ...earned],
    };
}

const todayString = () => new Date().toDateString();

// What the server says about today. It counts the days, so nothing else can break a streak.
type ActiveDay = {
    streak: number;
    longest: number;
    new_day: boolean;
    workout_days_this_week: number;
};

async function fetchActiveDay(rpcName: "record_active_day" | "reset_active_days"): Promise<ActiveDay | null> {
    const { data, error } = await supabase.rpc(rpcName, {
        p_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    if (error) console.error("Could not record today's activity:", error.message);
    return error ? null : data;
}

const activeDayFields = (day: ActiveDay) => ({
    currentStreak: day.streak,
    longestStreak: day.longest,
    workoutDaysThisWeek: day.workout_days_this_week,
    lastActivityDate: todayString(),
});

const rewardNewDay = (data: GamificationData, day: ActiveDay): GamificationData =>
    withAchievements(day.new_day ? { ...data, xp: data.xp + XP_REWARDS.DAILY_LOGIN } : data);

// The app can stay open past midnight, or lose its connection when it starts
async function refreshActiveDay() {
    const { userId, isLoaded, canSync, data } = useStore.getState();
    if (!userId || !isLoaded || document.visibilityState !== "visible") return;
    if (!canSync) return loadProgress(userId);
    if (data.lastActivityDate === todayString()) return;

    const day = await fetchActiveDay("record_active_day");
    if (day && useStore.getState().userId === userId) {
        setData(prev => rewardNewDay({ ...prev, ...activeDayFields(day) }, day));
    }
}

// Visitors have no account, so their streak is counted on the device.
function guestStreak(prev: GamificationData): Partial<GamificationData> {
    const today = todayString();
    if (useStore.getState().userId || prev.lastActivityDate === today) return {};
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const currentStreak = prev.lastActivityDate === yesterday.toDateString() ? prev.currentStreak + 1 : 1;
    return {
        currentStreak,
        longestStreak: Math.max(currentStreak, prev.longestStreak),
        lastActivityDate: today,
    };
}

async function loadProgress(userId: string | null) {
    useStore.setState({ data: defaultData, isLoaded: false, userId, canSync: false });

    const legacy = readStored(LEGACY_STORAGE_KEY);
    let stored = readStored(storageKey(userId));
    let data: GamificationData;
    let canSync = false;
    let day: ActiveDay | null = null;

    if (!userId) {
        data = { ...defaultData, ...(stored ?? legacy) };
    } else {
        const [{ data: profile, error }, activeDay] = await Promise.all([
            supabase
                .from("profiles")
                .select("xp, streak, total_workouts, chat_sessions, progress_logs")
                .eq("id", userId)
                .single(),
            fetchActiveDay("record_active_day"),
        ]);

        // Another account signed in while this one was loading
        if (useStore.getState().userId !== userId) return;

        if (profile && !error) {
            canSync = true;
            day = activeDay;
            // Take over the old shared copy only when it matches this account
            if (!stored && legacy?.xp && legacy.xp === profile.xp) {
                stored = legacy;
                localStorage.removeItem(LEGACY_STORAGE_KEY);
            }
            const local = { ...defaultData, ...stored };
            data = {
                ...local,
                xp: profile.xp ?? local.xp,
                currentStreak: profile.streak ?? local.currentStreak,
                totalWorkouts: profile.total_workouts ?? local.totalWorkouts,
                chatSessions: profile.chat_sessions ?? local.chatSessions,
                progressLogs: profile.progress_logs ?? local.progressLogs,
                ...(day && activeDayFields(day)),
            };
        } else {
            console.error("Could not load saved progress:", error?.message);
            data = { ...defaultData, ...stored, ...(activeDay && activeDayFields(activeDay)) };
        }
    }

    useStore.setState({ data, isLoaded: true, canSync });
    if (day) {
        const today = day;
        setData(prev => rewardNewDay(prev, today));
    }
}

// Saves run one at a time and always finish with the newest data.
let saving = false;
let saveAgain = false;

async function syncProfile() {
    if (saving) {
        saveAgain = true;
        return;
    }
    saving = true;
    try {
        do {
            saveAgain = false;
            const { data, userId, canSync } = useStore.getState();
            if (!userId || !canSync) continue;
            const { error } = await supabase
                .from("profiles")
                .update({
                    xp: data.xp,
                    level: getLevelFromXP(data.xp),
                    total_workouts: data.totalWorkouts,
                    chat_sessions: data.chatSessions,
                    progress_logs: data.progressLogs,
                    updated_at: new Date().toISOString()
                })
                .eq("id", userId);
            if (error) console.error("Could not save progress:", error.message);
        } while (saveAgain);
    } finally {
        saving = false;
    }
}

let started = false;

function startStore() {
    if (started) return;
    started = true;

    useStore.subscribe((state, previous) => {
        if (!state.isLoaded || state.data === previous.data) return;
        localStorage.setItem(storageKey(state.userId), JSON.stringify(state.data));
        // The first change is the load itself, so there is nothing new to save
        if (previous.isLoaded) void syncProfile();
    });

    document.addEventListener("visibilitychange", () => void refreshActiveDay());
    window.addEventListener("online", () => void refreshActiveDay());

    let current: string | null | undefined;
    supabase.auth.onAuthStateChange((_event, session) => {
        const userId = session?.user?.id ?? null;
        if (userId === current) return;
        current = userId;
        // Supabase must finish this callback before it can answer other requests
        setTimeout(() => void loadProgress(userId), 0);
    });
}

export function useGamification() {
    const data = useStore((state) => state.data);
    const isLoaded = useStore((state) => state.isLoaded);

    useEffect(startStore, []);

    /**
     * Helper to log activity to activity_logs table for charts/history
     */
    const logActivity = useCallback(async (type: 'workout' | 'nutrition' | 'chat' | 'progress', value: number = 0, metadata: any = {}) => {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) return;

        await supabase.from('activity_logs').insert({
            user_id: session.user.id,
            activity_type: type,
            value: value,
            metadata: metadata
        });
    }, []);


    // Award XP for an action
    const awardXP = useCallback((amount: number, reason: string) => {
        setData(prev => {
            const newXP = prev.xp + amount;
            console.log(`[Gamification] Awarded ${amount} XP for: ${reason}. Total: ${newXP}`);
            return { ...prev, xp: newXP };
        });
    }, []);

    // Record a workout completion
    const recordWorkout = useCallback((durationMinutes: number = 45, baseXP: number = XP_REWARDS.WORKOUT_GENERATED): number => {
        logActivity('workout', durationMinutes);

        const today = new Date().toDateString();
        let earned = 0;

        setData(prev => {
            const streakData = guestStreak(prev);
            const currentStreak = streakData.currentStreak ?? prev.currentStreak;

            const isAlreadyWorkoutToday = prev.lastWorkoutDate === today;
            const newWorkouts = prev.totalWorkouts + 1;
            const streakBonus = currentStreak * XP_REWARDS.STREAK_BONUS;
            const xpToAdd = isAlreadyWorkoutToday ? 0 : (baseXP + streakBonus);
            earned = xpToAdd;

            const updatedData = {
                ...prev,
                ...streakData,
                totalWorkouts: newWorkouts,
                workoutDaysThisWeek: prev.workoutDaysThisWeek + (isAlreadyWorkoutToday ? 0 : 1),
                xp: prev.xp + xpToAdd,
                lastWorkoutDate: today,
            };


            console.log(`[Gamification] Workout recorded. Total: ${newWorkouts}, Streak: ${currentStreak}, XP: ${updatedData.xp}`);
            return withAchievements(updatedData);
        });

        return earned;
    }, [logActivity]);

    // Gym check-in, once a day. Returns the XP earned.
    const recordGymCheckIn = useCallback((): number => {
        const today = new Date().toDateString();
        if (useStore.getState().data.lastCheckInDate === today) return 0;
        setData(prev => ({ ...prev, xp: prev.xp + XP_REWARDS.GYM_CHECK_IN, lastCheckInDate: today }));
        return XP_REWARDS.GYM_CHECK_IN;
    }, []);

    // Saving a macro plan, rewarded once a day. Returns the XP earned.
    const recordDietLog = useCallback((): number => {
        const today = new Date().toDateString();
        if (useStore.getState().data.lastDietLogDate === today) return 0;
        setData(prev => ({ ...prev, xp: prev.xp + XP_REWARDS.DIET_LOG, lastDietLogDate: today }));
        return XP_REWARDS.DIET_LOG;
    }, []);

    // Record a chat session
    const recordChatSession = useCallback(() => {
        logActivity('chat');

        const today = new Date().toDateString();

        setData(prev => {
            const newSessions = prev.chatSessions + 1;

            const updatedData = {
                ...prev,
                ...guestStreak(prev),
                chatSessions: newSessions,
                xp: prev.xp + XP_REWARDS.CHAT_SESSION,
            };


            console.log(`[Gamification] Chat session recorded. Total: ${newSessions}, Streak: ${updatedData.currentStreak}`);
            return withAchievements(updatedData);
        });
    }, [logActivity]);

    // Record a progress log
    const recordProgressLog = useCallback(() => {
        logActivity('progress');

        const today = new Date().toDateString();
        const xpToAdd = data.lastProgressLogDate === today ? 0 : XP_REWARDS.PROGRESS_LOG;

        setData(prev => {
            const isAlreadyLoggedToday = prev.lastProgressLogDate === today;
            const newLogs = prev.progressLogs + 1;

            // Only award XP if not already logged today (using prev to be absolutely safe for state)
            const safeXpToAdd = isAlreadyLoggedToday ? 0 : XP_REWARDS.PROGRESS_LOG;

            const updatedData = {
                ...prev,
                ...guestStreak(prev),
                progressLogs: newLogs,
                xp: prev.xp + safeXpToAdd,
                lastProgressLogDate: today,
            };


            if (safeXpToAdd > 0) {
                console.log(`[Gamification] Progress log recorded. XP awarded: ${safeXpToAdd}. Total XP: ${updatedData.xp}`);
            } else {
                console.log(`[Gamification] Progress log recorded. Daily XP limit reached.`);
            }
            return withAchievements(updatedData);
        });

        return xpToAdd;
    }, [logActivity, data.lastProgressLogDate]);

    // A visitor's first open of the day. For accounts the server counts the days.
    const recordDailyLogin = useCallback(() => {
        setData(prev => {
            const streak = guestStreak(prev);
            if (!streak.lastActivityDate) return prev;
            return withAchievements({ ...prev, ...streak, xp: prev.xp + XP_REWARDS.DAILY_LOGIN });
        });
    }, []);

    // Handle daily login XP award
    useEffect(() => {
        if (isLoaded) {
            recordDailyLogin();
        }
    }, [isLoaded, recordDailyLogin]);

    /**
     * Helper to fetch activity logs for the last 7 days
     */
    const getWeeklyActivity = useCallback(async () => {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) return [];

        const sevenDaysAgo = new Date();
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

        const { data, error } = await supabase
            .from('activity_logs')
            .select('*')
            .eq('user_id', session.user.id)
            .gte('created_at', sevenDaysAgo.toISOString())
            .order('created_at', { ascending: true });

        return data || [];
    }, []);

    // Reset all data. The store saves the change.
    const resetData = useCallback(async () => {
        const day = useStore.getState().userId ? await fetchActiveDay("reset_active_days") : null;
        setData({ ...defaultData, ...(day && activeDayFields(day)) });
    }, []);

    // Get current level
    const level = getLevelFromXP(data.xp);
    const xpProgress = getXPProgress(data.xp);
    const xpToNextLevel = getXPForNextLevel(level) - data.xp;

    return {
        // Data
        xp: data.xp,
        level,
        xpProgress,
        xpToNextLevel,
        nextLevelXp: getXPForNextLevel(level),
        hasCheckedInToday: data.lastCheckInDate === new Date().toDateString(),
        currentStreak: data.currentStreak,
        longestStreak: data.longestStreak,
        workoutDaysThisWeek: data.workoutDaysThisWeek,
        totalWorkouts: data.totalWorkouts,
        chatSessions: data.chatSessions,
        progressLogs: data.progressLogs,
        unlockedAchievements: data.unlockedAchievements,
        isLoaded,

        // Actions
        awardXP,
        recordWorkout,
        recordGymCheckIn,
        recordDietLog,
        recordChatSession,
        recordProgressLog,
        resetData,
        recordDailyLogin,
        getWeeklyActivity,
        logActivity
    };
}
