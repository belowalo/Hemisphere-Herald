import { HemisphereHeraldApp } from "@/components/world-pulse-app";

export default function Home() {
  return <HemisphereHeraldApp liveWorldUrl="/api/live-news?scope=world-live" />;
}
