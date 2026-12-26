import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";

interface User {
  id: string;
  email: string;
  username?: string;
  avatar_url?: string;
  created_at?: string;
}

export function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    // Check if Supabase is properly configured
    if (!import.meta.env.VITE_SUPABASE_URL || import.meta.env.VITE_SUPABASE_URL === 'https://placeholder.supabase.co') {
      setIsLoading(false);
      return;
    }

    // Get initial session
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user) {
        setUser({
          id: session.user.id,
          email: session.user.email!,
          username: (session.user as any).username || session.user.email!.split('@')[0],
          avatar_url: (session.user as any).avatar_url,
          created_at: session.user.created_at,
        });
      } else {
        const storedBioUser = localStorage.getItem('smartfit_biometric_active_user');
        if (storedBioUser) {
          try {
            setUser(JSON.parse(storedBioUser));
          } catch (e) {
            console.warn("Failed to parse biometric user from localStorage", e);
          }
        }
      }
      setIsLoading(false);
    });

    // Listen for auth changes (only if Supabase is configured)
    let subscription: any = null;
    if (import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_URL !== 'https://placeholder.supabase.co') {
      const { data: { subscription: authSubscription } } = supabase.auth.onAuthStateChange((event, session) => {
        if (session?.user) {
          setUser({
            id: session.user.id,
            email: session.user.email!,
            username: (session.user as any).username || session.user.email!.split('@')[0],
            avatar_url: (session.user as any).avatar_url,
          created_at: session.user.created_at,
          });
        } else {
          const storedBioUser = localStorage.getItem('smartfit_biometric_active_user');
          if (storedBioUser) {
            try {
              setUser(JSON.parse(storedBioUser));
            } catch (_) {
              setUser(null);
            }
          } else {
            setUser(null);
          }
        }
      });
      subscription = authSubscription;
    }

    return () => {
      if (subscription) {
        subscription.unsubscribe();
      }
    };
  }, []);

  const logout = async () => {
    localStorage.removeItem("smartfit_biometric_active_user");
    sessionStorage.removeItem("smartfit_checkin_prompted");
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
  };

  return {
    logout,
    user,
    isAuthenticated: !!user,
    isLoading,
  };
}
