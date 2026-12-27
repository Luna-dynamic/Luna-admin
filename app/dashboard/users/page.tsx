"use client";
import UsersTable from "@/components/admin/UserTable";
import Link from "next/link";
import React, { Suspense } from "react";
import { useAuth } from "@/context/AuthContext";
import { Plus } from "lucide-react";


const Subs = () => {
  const { user } = useAuth();
 
  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
      <div className="p-4 lg:p-6 border-b flex flex-wrap gap-3 border-gray-200">
        <div className="flex flex-1 flex-col justify-center">
          <h3 className="text-lg font-semibold">User Management</h3>
          <p className="text-sm text-gray-600 mt-1">
            Manage users and account status
          </p>
        </div>

        <div className="flex flex-wrap gap-2 items-center">
          {user?.access?.registrations && <Link href="/dashboard/organization?tab=Registrations" className="text-sm px-3 py-2 rounded-lg border text-blue-800">Registration approvals</Link>}
          <Link
            href={"/dashboard/users/new"}
            className="cursor-pointer flex items-center text-sm gap-2 border rounded-sm
   p-2"
          >
            <span><Plus className="text-sm w-4"></Plus></span>Create New User
          </Link>
        </div>
      </div>
      
        <Suspense fallback={<p className="p-5">Opening accounts…</p>}><UsersTable/></Suspense>
    
    </div>
  );
};

export default Subs;
