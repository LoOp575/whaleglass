import type { Metadata } from "next";
import Home from "../page";

export const metadata: Metadata = {
  title: "Microstructure Lab — WhaleGlass",
  description: "Laboratorium riset terpisah WhaleGlass untuk OFI, Micro-Price, dan directional research horizon lima menit.",
  alternates: { canonical: "/microstructure-lab" },
};

export default function MicrostructureLabPage() {
  return <Home initialTab="micro" />;
}
