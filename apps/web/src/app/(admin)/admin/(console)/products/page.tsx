import type { Metadata } from "next";
import { AdminProducts } from "@/components/admin/AdminProducts";

export const metadata: Metadata = { title: "体験・掲載管理" };
export default function AdminProductsPage() { return <AdminProducts />; }
