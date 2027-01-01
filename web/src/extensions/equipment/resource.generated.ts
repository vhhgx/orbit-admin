import type { ResourceConfig } from '@/config/resources'

export const resource: ResourceConfig = {
  "key": "equipment",
  "title": "设备台账",
  "idKey": "equipmentId",
  "endpoint": "/business/equipment",
  "permission": "business:equipment",
  "exportable": true,
  "eyebrow": "业务应用",
  "description": "数据按角色和所属部门授权，详情、编辑和导出分别校验。",
  "columns": [
    {
      "key": "equipmentId",
      "label": "编号"
    },
    {
      "key": "equipmentName",
      "label": "设备名称",
      "dict": ""
    },
    {
      "key": "assetNo",
      "label": "资产编码",
      "dict": ""
    },
    {
      "key": "location",
      "label": "安装地点",
      "dict": ""
    },
    {
      "key": "status",
      "label": "使用状态",
      "dict": "sys_normal_disable"
    },
    {
      "key": "remark",
      "label": "备注",
      "dict": ""
    }
  ],
  "fields": [
    {
      "key": "equipmentName",
      "label": "设备名称",
      "type": "text",
      "required": true,
      "dict": "",
      "createOnly": false,
      "editOnly": false
    },
    {
      "key": "assetNo",
      "label": "资产编码",
      "type": "text",
      "required": true,
      "dict": "",
      "createOnly": false,
      "editOnly": false
    },
    {
      "key": "location",
      "label": "安装地点",
      "type": "text",
      "required": false,
      "dict": "",
      "createOnly": false,
      "editOnly": false
    },
    {
      "key": "status",
      "label": "使用状态",
      "type": "select",
      "required": true,
      "dict": "sys_normal_disable",
      "createOnly": false,
      "editOnly": false
    },
    {
      "key": "remark",
      "label": "备注",
      "type": "textarea",
      "required": false,
      "dict": "",
      "createOnly": false,
      "editOnly": false
    }
  ],
  "filters": [
    {
      "key": "equipmentName",
      "label": "设备名称",
      "type": "text",
      "required": true,
      "dict": "",
      "createOnly": false,
      "editOnly": false
    },
    {
      "key": "assetNo",
      "label": "资产编码",
      "type": "text",
      "required": true,
      "dict": "",
      "createOnly": false,
      "editOnly": false
    },
    {
      "key": "location",
      "label": "安装地点",
      "type": "text",
      "required": false,
      "dict": "",
      "createOnly": false,
      "editOnly": false
    },
    {
      "key": "status",
      "label": "使用状态",
      "type": "select",
      "required": true,
      "dict": "sys_normal_disable",
      "createOnly": false,
      "editOnly": false
    }
  ]
}
