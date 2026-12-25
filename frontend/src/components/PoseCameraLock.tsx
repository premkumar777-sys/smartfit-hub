import { Lock } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";

/** Shown in place of the camera launch panel when the user's plan does not include it. */
export function PoseCameraLock() {
  const navigate = useNavigate();

  return (
    <div className="relative z-10 max-w-md mx-auto flex flex-col items-center text-center p-6">
      <div className="w-16 h-16 rounded-2xl bg-[#00FF9C]/10 border border-[#00FF9C]/30 flex items-center justify-center text-[#00FF9C] mb-4">
        <Lock className="w-7 h-7" />
      </div>
      <h3 className="text-lg font-extrabold text-white mb-1.5">The AI pose camera is part of Pro</h3>
      <p className="text-xs text-white/70 leading-relaxed mb-5 max-w-sm">
        Get live rep counting and form tips from your camera. The 3D exercise demos stay free.
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button
          type="button"
          onClick={() => navigate("/upgrade")}
          className="bg-[#00FF9C] hover:bg-[#00e58a] text-black font-bold text-xs rounded-xl px-6"
        >
          See Pro
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => navigate("/3d-trainer")}
          className="border-white/15 text-white hover:bg-white/5 text-xs rounded-xl px-6"
        >
          Open 3D demos
        </Button>
      </div>
    </div>
  );
}
