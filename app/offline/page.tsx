import type { Metadata } from "next";
import { PageColumn } from "@/app/_ui/page-column";
import { SavedList } from "./saved-list";

export const metadata: Metadata = { title: "Rig List" };

// The app shell the service worker keeps (public/sw.js): no data in it. With
// no signal it stands in for any page, and draws the list kept on this phone.
export default function OfflinePage() {
  return (
    <PageColumn>
      <SavedList />
    </PageColumn>
  );
}
