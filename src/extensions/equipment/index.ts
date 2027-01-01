// 本文件保留手写业务规则。数据结构更新由 definition.generated.ts 管理。
import { defineGeneratedModule } from "../../modules/atelier/generated.js";
import { definition } from "./definition.generated.js";

import { repairFlow } from "./repairs.js";
import { countOpen } from "../../modules/work/model.js";

const equipment = defineGeneratedModule(definition);
equipment.workflow = repairFlow;
equipment.actions = {
  ...equipment.actions, report: "发起报修", dispatch: "受理与派工", repair: "维修完工", accept: "验收",
  statistics: "工作量报表"
};
equipment.inFlight = db => countOpen(db, equipment.id);
export default equipment;
