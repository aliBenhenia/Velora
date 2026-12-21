"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Eye, XCircle, Loader } from "lucide-react";
import api from "@/lib/api";
import { useRouter } from "next/navigation";
import Image from "next/image";

const BACKEND_URL = process.env.NEXT_PUBLIC_BASE_URL ?? '';
interface Viewer {
  id: number;
  username: string;
  first_name: string;
  last_name: string;
  completed_profile: boolean;
  viewed_at?: string;
  picture?: string | null;
  city?: string;
  country?: string;
}

export default function ProfileViewsPage() {
  const [viewers, setViewers] = useState<Viewer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    const fetchViewers = async () => {
      try {
        const res = await api.get("/profile/views");

        const data = res.data?.viewers || res.data;

        // Handle both array and single-object responses
        if (Array.isArray(data)) {
          setViewers(data);
        } else if (data && typeof data === "object") {
          setViewers([data]);
        } else {
          setViewers([]);
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Unknown error");
      } finally {
        setLoading(false);
      }
    };

    fetchViewers();
  }, []);

  // === Loading ===
  if (loading) {
    return (
      <div className="min-h-screen bg-linear-to-br flex items-center justify-center p-4">
        <motion.div
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1 }}
          className="bg-gray-800/50 backdrop-blur-lg rounded-2xl p-8 text-center border border-white/10"
        >
          <Loader className="w-12 h-12 mx-auto mb-4 text-purple-400 animate-spin" />
          <p className="text-gray-300">Loading profile views...</p>
        </motion.div>
      </div>
    );
  }

  // === Error / Empty ===
  if (error || viewers.length === 0) {
    return (
      <div className="min-h-screen bg-linear-to-br flex items-center justify-center p-4">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-gray-800/60 backdrop-blur-xl rounded-2xl p-8 text-center max-w-md border shadow-2xl"
        >
          <XCircle className="w-16 h-16 mx-auto mb-4 text-red-400" />
          <h2 className="text-2xl font-bold text-white mb-2">No Views Yet</h2>
          <p className="text-gray-300 mb-6">
            {error || "No one has viewed your profile yet."}
          </p>
        </motion.div>
      </div>
    );
  }

  // === Main Content ===
  return (
    <div className="min-h-screen text-white py-12 px-4">
      <div className="max-w-4xl mx-auto">
        <motion.h1
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-3xl font-bold mb-8 flex items-center gap-3"
        >
          <Eye className="w-8 h-8 text-purple-400" />
          Who Viewed You
        </motion.h1>

        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="grid grid-cols-1 sm:grid-cols-2 gap-4"
        >
          {viewers.map((v) => (
            <div
              key={v.id}
              className="bg-white/10 backdrop-blur-sm rounded-2xl p-4 flex items-center gap-4 border border-white/20 hover:shadow-xl hover:shadow-purple-500/20 transition-all"
            >
              {/* Profile Picture */}
              <Image
                src={`${v.picture ? v.picture : '/default_profile_picture.png'}`}
                alt={`${v.first_name} ${v.last_name}`}
                height={100}
                width={100}
                className="w-12 h-12 rounded-full object-cover border border-white/20"
              />

              {/* Viewer Info */}
              <div className="flex-1">
                <button
                  onClick={() => router.push(`/profile/${v.username}`)}
                  className="font-semibold text-white hover:underline hover:text-purple-400 transition-colors"
                >
                  {v.first_name} {v.last_name} @{v.username}
                </button>
                <p className="text-gray-400 text-sm">
                  {v.city && v.country ? `${v.city}, ${v.country}` : ""}
                </p>
                {v.viewed_at && (
                  <p className="text-gray-500 text-xs">
                    Viewed at: {new Date(v.viewed_at).toLocaleString()}
                  </p>
                )}
              </div>
            </div>
          ))}
        </motion.div>
      </div>
    </div>
  );
}
