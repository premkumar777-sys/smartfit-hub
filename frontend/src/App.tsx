import { lazy, Suspense, useEffect } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, useLocation, Navigate } from "react-router-dom";
import { Header } from "@/components/Header";
import { ThemeProvider } from "@/components/ThemeProvider";
import { FloatingChatbot } from "@/components/FloatingChatbot";
import { Footer } from "@/components/Footer";
import ErrorBoundary from "@/components/ErrorBoundary";
import { ScrollToTop } from "@/components/ScrollToTop";
import { Loader2 } from "lucide-react";
import { InstallPrompt } from "@/components/InstallPrompt";
import CookieConsent from "@/components/CookieConsent";
import { MotionConfig } from "framer-motion";
import { useReducedMotion } from "@/hooks/useReducedMotion";

// Lazy load pages
const Home = lazy(() => import("./pages/Home"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Auth = lazy(() => import("./pages/Auth"));
const AIWorkout = lazy(() => import("./pages/AIWorkout"));
const Nutrition = lazy(() => import("./pages/Nutrition"));
const Progress = lazy(() => import("./pages/Progress"));
const Guides = lazy(() => import("./pages/Guides"));
const AITrainer = lazy(() => import("./pages/AITrainer"));
const Gamification = lazy(() => import("./pages/Gamification"));
const CameraOffWorkout = lazy(() => import("./pages/CameraOffWorkout"));
const Profile = lazy(() => import("./pages/Profile"));
const PaymentSuccess = lazy(() => import("./pages/PaymentSuccess"));
const VerifyPayment = lazy(() => import("./pages/VerifyPayment"));
const Settings = lazy(() => import("./pages/Settings"));
const Pricing = lazy(() => import("./pages/Pricing"));
const GymAnalytics = lazy(() => import("./pages/GymAnalytics"));
const TrainerTools = lazy(() => import("./pages/TrainerTools"));
const OnlineCoaching = lazy(() => import("./pages/OnlineCoaching"));
const BecomeCoach = lazy(() => import("./pages/BecomeCoach"));
const GymFinder = lazy(() => import("./pages/GymFinder"));
const PrivacyPolicy = lazy(() => import("./pages/PrivacyPolicy"));
const TermsOfService = lazy(() => import("./pages/TermsOfService"));
const RefundPolicy = lazy(() => import("./pages/RefundPolicy"));
const ShippingPolicy = lazy(() => import("./pages/ShippingPolicy"));
const ContactUs = lazy(() => import("./pages/ContactUs"));
const DeleteAccount = lazy(() => import("./pages/DeleteAccount"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const BusinessLanding = lazy(() => import("./pages/business/BusinessLanding"));
const PaymentSolutions = lazy(() => import("./pages/business/PaymentSolutions"));
const SecurityAccess = lazy(() => import("./pages/business/SecurityAccess"));
const EquipmentIntegration = lazy(() => import("./pages/business/EquipmentIntegration"));
const RoadToICN = lazy(() => import("./pages/RoadToICN"));
const WorkoutSession = lazy(() => import("./pages/WorkoutSession"));
const Giveaway = lazy(() => import("./pages/Giveaway"));
const ObFitnessChallenge = lazy(() => import("./pages/ObFitnessChallenge"));
const EventsAdmin = lazy(() => import("./pages/EventsAdmin"));
const Events = lazy(() => import("./pages/Events"));
const NotFound = lazy(() => import("./pages/NotFound"));
const GenderSelection = lazy(() => import("./pages/onboarding/GenderSelection"));
const GoalSelection = lazy(() => import("./pages/onboarding/GoalSelection"));
const TrainingDays = lazy(() => import("./pages/onboarding/TrainingDays"));
const BodyMetrics = lazy(() => import("./pages/onboarding/BodyMetrics"));
const FirstWeekPlan = lazy(() => import("./pages/onboarding/FirstWeekPlan"));

import { SplashScreen } from "@/components/SplashScreen";
import { BottomNavigation } from "@/components/BottomNavigation";
import { PwaMobileWrapper } from "@/components/PwaMobileWrapper";
import { usePreventZoom } from "@/hooks/usePreventZoom";
import { useAndroidBackButton } from "@/hooks/useAndroidBackButton";
import { initLocalNotificationScheduler, syncExistingPushSubscription } from "@/lib/pushNotifications";
import { NotificationPermissionModal } from "@/components/NotificationPermissionModal";

const queryClient = new QueryClient();

const AppContent = () => {
  const prefersReducedMotion = useReducedMotion();
  const location = useLocation();

  // Block zooming globally (mobile pinch, double tap, desktop shortcuts)
  usePreventZoom();

  // Handle Android hardware back button and gestures cleanly across routes & dialogs
  useAndroidBackButton();

  // Initialize background local notification scheduler & auto-sync existing push subscriptions to Supabase
  useEffect(() => {
    initLocalNotificationScheduler();
    syncExistingPushSubscription();
  }, []);

  // Send route change updates to parent PWA frame when running inside the PWA iframe
  useEffect(() => {
    const isInIframe = window.self !== window.top;
    if (isInIframe) {
      window.top?.postMessage({
        type: 'PWA_ROUTE_CHANGED',
        pathname: location.pathname,
        search: location.search
      }, window.location.origin);
    }
  }, [location]);

  const isAuthPage = location.pathname === "/auth";
  const isWorkoutSessionPage = location.pathname === "/workout-session" || location.pathname.startsWith("/app/workout");
  const isOnboardingPage = location.pathname.startsWith("/onboarding");
  const isSettingsPage = location.pathname === "/settings" || location.pathname === "/app/settings";
  const isProfilePage = location.pathname === "/profile" || location.pathname === "/app/profile";
  const isTodayPage = location.pathname === "/app/today" || location.pathname === "/dashboard";
  const is3dTrainerPage = location.pathname === "/3d-trainer";

  const isMainAppTab =
    isTodayPage ||
    location.pathname === "/ai-trainer" ||
    location.pathname === "/home-workouts" ||
    location.pathname === "/app/progress" ||
    location.pathname === "/progress" ||
    location.pathname === "/app/nutrition" ||
    location.pathname === "/nutrition" ||
    location.pathname === "/app/explore" ||
    location.pathname === "/guides";

  const hideLayout = isAuthPage || isWorkoutSessionPage || isOnboardingPage;
  const hideHeader = hideLayout || isTodayPage || isSettingsPage || isProfilePage || isWorkoutSessionPage || is3dTrainerPage;
  const hideFooter = hideLayout || isMainAppTab || isSettingsPage || isProfilePage || is3dTrainerPage;
  const hideChatbot = hideLayout || isSettingsPage || location.pathname === "/ai-trainer" || isWorkoutSessionPage || is3dTrainerPage;

  const isConfigMissing = !import.meta.env.VITE_SUPABASE_URL || import.meta.env.VITE_SUPABASE_URL === 'https://placeholder.supabase.co';

  if (isConfigMissing) {
    return (
      <div className="min-h-screen bg-[#0a0a0a] flex flex-col items-center justify-center p-6 text-white text-center">
        <div className="max-w-md w-full bg-[#111111]/85 backdrop-blur-md p-8 rounded-3xl border border-red-500/20 space-y-6 shadow-2xl">
          <div className="w-16 h-16 bg-red-500/10 border border-red-500/30 rounded-2xl flex items-center justify-center mx-auto text-red-500 animate-pulse">
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-8 h-8">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
            </svg>
          </div>
          <h2 className="text-2xl font-bold">Supabase Configuration Required</h2>
          <p className="text-gray-400 text-sm leading-relaxed">
            The application is missing database credentials. Please configure the environment variables on your hosting platform (Vercel, Netlify, etc.):
          </p>
          <div className="bg-black/50 p-4 rounded-xl font-mono text-xs text-left space-y-2 border border-white/5">
            <div className="text-gray-500"># Add these to environment settings:</div>
            <div><span className="text-[#00FF9C]">VITE_SUPABASE_URL</span>=your_supabase_url</div>
            <div><span className="text-[#00FF9C]">VITE_SUPABASE_ANON_KEY</span>=your_supabase_anon_key</div>
          </div>
          <p className="text-xs text-zinc-500 leading-normal">
            Note: After adding them to your deployment dashboard, you must trigger a new deploy/build for the bundler to embed them.
          </p>
        </div>
      </div>
    );
  }

  return (
    <PwaMobileWrapper>
      <MotionConfig reducedMotion={prefersReducedMotion ? "always" : "user"}>
        <Toaster />
        <Sonner />
        <InstallPrompt />
        <ScrollToTop />
        <CookieConsent />
        <NotificationPermissionModal />
        <ErrorBoundary>
          {!hideChatbot && <FloatingChatbot />}
          {!hideHeader && <Header />}
          <Suspense fallback={<SplashScreen />}>
            <Routes>
              {/* Public & Marketing */}
              <Route path="/" element={<Home />} />
              <Route path="/auth" element={<Auth />} />
              <Route path="/pricing" element={<Pricing />} />
              <Route path="/business" element={<BusinessLanding />} />
              <Route path="/business/payments" element={<PaymentSolutions />} />
              <Route path="/business/security" element={<SecurityAccess />} />
              <Route path="/business/equipment" element={<EquipmentIntegration />} />

              {/* Consumer Workspace */}
              <Route path="/app/today" element={<Dashboard />} />
              <Route path="/app/workout/session" element={<WorkoutSession />} />
              <Route path="/app/workout/feedback" element={<AIWorkout />} />
              <Route path="/app/progress" element={<Progress />} />
              <Route path="/app/explore" element={<Guides />} />
              <Route path="/app/profile" element={<Profile />} />
              <Route path="/app/nutrition" element={<Nutrition />} />

              {/* Trainer Workspace */}
              <Route path="/trainer/triage" element={<TrainerTools />} />
              <Route path="/trainer/clients" element={<OnlineCoaching />} />
              
              {/* Gym Owner Workspace */}
              <Route path="/owner/overview" element={<GymAnalytics />} />

              {/* Legacy / To-Be-Refactored Components (Kept to prevent breaking during modular migration) */}
              <Route path="/dashboard" element={<Dashboard />} />
              <Route path="/ai-workout" element={<AIWorkout />} />
              <Route path="/nutrition" element={<Nutrition />} />
              <Route path="/progress" element={<Progress />} />
              <Route path="/guides" element={<Guides />} />
              <Route path="/home-workouts" element={<AIWorkout />} />
              <Route path="/ai-trainer" element={<AITrainer />} />
              <Route path="/gamification" element={<Gamification />} />
              <Route path="/3d-trainer" element={<CameraOffWorkout />} />
              <Route path="/profile" element={<Profile />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/app/settings" element={<Settings />} />
              <Route path="/gym-analytics" element={<GymAnalytics />} />
              <Route path="/gym-analytics/ai" element={<GymAnalytics />} />
              <Route path="/trainer-tools" element={<TrainerTools />} />
              <Route path="/online-coaching" element={<OnlineCoaching />} />
              <Route path="/pro-coaching" element={<OnlineCoaching />} />
              <Route path="/coaching" element={<OnlineCoaching />} />
              <Route path="/one-on-one" element={<OnlineCoaching />} />
              <Route path="/app/coaching" element={<OnlineCoaching />} />
              <Route path="/app/online-coaching" element={<OnlineCoaching />} />
              <Route path="/app/pro-coaching" element={<OnlineCoaching />} />
              <Route path="/become-a-coach" element={<BecomeCoach />} />
              <Route path="/become-coach" element={<BecomeCoach />} />
              <Route path="/features" element={<AIWorkout />} />
              <Route path="/gyms/*" element={<GymFinder />} />

              {/* Legal & Misc Pages */}
              <Route path="/privacy" element={<PrivacyPolicy />} />
              <Route path="/terms" element={<TermsOfService />} />
              <Route path="/refund" element={<RefundPolicy />} />
              <Route path="/shipping" element={<ShippingPolicy />} />
              <Route path="/contact" element={<ContactUs />} />
              <Route path="/delete-account" element={<DeleteAccount />} />
              <Route path="/payment-success" element={<PaymentSuccess />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/upgrade" element={<VerifyPayment />} />
              <Route path="/road-to-icn" element={<RoadToICN />} />
              <Route path="/workout-session" element={<WorkoutSession />} />
              <Route path="/giveaway" element={<Giveaway />} />
              <Route path="/events/campus-clash" element={<Navigate to="/events/ob-fitness" replace />} />
              <Route path="/events/ob-fitness" element={<ObFitnessChallenge />} />
              <Route path="/events/ob-fitness-showdown" element={<Navigate to="/events/ob-fitness" replace />} />
              <Route path="/events/ob-fitness-showdown-2026" element={<Navigate to="/events/ob-fitness" replace />} />
              <Route path="/events/fitness-challenge" element={<Navigate to="/events/ob-fitness" replace />} />
              <Route path="/fitness-challenge" element={<Navigate to="/events/ob-fitness" replace />} />
              <Route path="/ob-fitness" element={<Navigate to="/events/ob-fitness" replace />} />
              <Route path="/ob-fitness-challenge" element={<Navigate to="/events/ob-fitness" replace />} />
              <Route path="/events/admin" element={<EventsAdmin />} />
              <Route path="/admin" element={<EventsAdmin />} />
              <Route path="/events" element={<Events />} />
              {/* Onboarding */}
              <Route path="/onboarding/basics" element={<GenderSelection />} />
              <Route path="/onboarding/goals" element={<GoalSelection />} />
              <Route path="/onboarding/training-days" element={<TrainingDays />} />
              <Route path="/onboarding/body-metrics" element={<BodyMetrics />} />
              <Route path="/onboarding/first-week" element={<FirstWeekPlan />} />

              {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
          {!hideLayout && <BottomNavigation />}
          {!hideFooter && <Footer />}
        </ErrorBoundary>
      </MotionConfig>
    </PwaMobileWrapper>
  );
};

const App = () => {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <BrowserRouter>
            <AppContent />
          </BrowserRouter>
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
};

export default App;
