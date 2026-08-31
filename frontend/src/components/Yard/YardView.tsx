import PortMap from "../Map/PortMap";
import { Card, PageHeader } from "../ui/ui";

export default function YardView() {
  return (
    <div className="w-[min(1240px,100%-2rem)] mx-auto pb-8">
      <PageHeader />

      {/* Interactive map */}
      <Card className="!p-0 overflow-hidden" hover={false}>
        <div className="h-[calc(100vh-320px)] min-h-[460px]">
          <PortMap />
        </div>
      </Card>
    </div>
  );
}