import test from "node:test";
import assert from "node:assert/strict";
import {characterFromRow} from "../src/character-row.mjs";

test("M48 角色資料投影：完整 Web row 欄位、原型別及 null/JSON 契約",()=>{
  const row={name:"角色",gender:"other",town_id:2,money:101,bank:202,body_energy:303,
    brain_energy:404,recovered_at:505,job_id:"legacy-2",salary_payment:"bank",
    work_progress:6,last_work_at:707,work_count:8,height:169,weight:61,bmi:21.36,
    job_experience:9,job_work_count:10,mastered_job:null,stats_json:'{"power":11,"love":12}',
    last_school_day:"2026-12-01",last_gym_at:1300,gym_ready_at:1400,classroom_ready_at:1500,
    last_meal_at:1600,health_index:17,last_health_day:"2026-12-02",last_event_day:"2026-12-03",
    kpoint:-18,user_id:99,created_at:1000,privateExtra:"not projected"};
  const expected={name:"角色",gender:"other",townId:2,money:101,bank:202,bodyEnergy:303,
    brainEnergy:404,recoveredAt:505,jobId:"legacy-2",salaryPayment:"bank",workProgress:6,
    lastWorkAt:707,workCount:8,height:169,weight:61,bmi:21.36,jobExperience:9,jobWorkCount:10,
    masteredJob:null,stats:{power:11,love:12},lastSchoolDay:"2026-12-01",lastGymAt:1300,
    gymReadyAt:1400,classroomReadyAt:1500,lastMealAt:1600,healthIndex:17,
    lastHealthDay:"2026-12-02",lastEventDay:"2026-12-03",kpoint:-18};
  const before={...row};
  const actual=characterFromRow(row);
  assert.deepEqual(actual,expected);
  assert.deepEqual(Object.keys(actual),Object.keys(expected));
  actual.stats.power=100;
  assert.deepEqual(characterFromRow(row),expected);
  assert.deepEqual(row,before);
  assert.equal(characterFromRow(undefined),null);
  assert.equal(characterFromRow(null),null);
  assert.throws(()=>characterFromRow({...row,stats_json:"broken"}),SyntaxError);
  const historical=characterFromRow({...row,salary_payment:null,classroom_ready_at:undefined,stats_json:"null"});
  assert.equal(historical.salaryPayment,null);
  assert.equal(historical.classroomReadyAt,undefined);
  assert.equal(historical.stats,null);
});
