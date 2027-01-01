# equipment

在项目根目录执行 npm run module -- 下载包.zip 预检，再加 --apply 安装。运行 npm run typecheck、npm run build、npm --prefix web run build 和 npx vitest run test/equipment.generated.test.ts。重启服务，在交付中心的业务模块中启用，按需给角色分配业务目录、页面和操作。

生成区只在显式 --regenerate 时更新。手工规则写在前后端的 index 文件中。表结构变化先自行迁移，已有数据如缺少归属，仅全部数据角色可见。权限前缀 business:equipment，服务和页面路径 /business/equipment。
