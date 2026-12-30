import type { Metadata } from "next";
import Home from "../page";
export const metadata:Metadata={title:"Quantitative Intelligence — WhaleGlass",description:"Riset kuantitatif WhaleGlass: Fokker-Planck, Clayton Copula, Graph Theory, Order Flow, Open Interest, dan anomaly detection.",alternates:{canonical:"/quantitative-intelligence"}};
export default function QuantitativeIntelligencePage(){return <Home initialTab="quant"/>;}
