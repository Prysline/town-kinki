import test from "node:test";
import assert from "node:assert/strict";
import {projectSnapshotTrainingJobs} from "../src/snapshot-training-jobs.mjs";
import {createCharacterData,WORK_COOLDOWN_MS,jobEligibility} from "../src/engine.mjs";
import {trainingAvailability} from "../src/training.mjs";

const now=1700000000000,today="2023-11-15";
const deps={WORK_COOLDOWN_MS,trainingAvailability,jobEligibility};
const lesson={key:"school-1",type:"school",name:"課程",price:100,energyCost:1,bodyCost:0,brainCost:1,weightLoss:0,gains:{kokugo:1},cooldownMs:0};
const job={key:"legacy-2",name:"工作",originalName:"仕事",translated:true,rank:1,requirements:{},bmiMin:0,bmiMax:0,gender:null,minHeight:0,salary:100,payEvery:1,bonusRate:1,raiseRate:1,bodyCost:1,brainCost:1,previousJob:null};
const keys=["workCooldownMs","schoolRemainingToday","gymCooldownMs","classroomCooldownMs","classroomCreditCards","trainingLessons","jobs"];

test("M62 主狀態工作訓練：原規則、雙付款拒絕及職業條件、欄序與角色不變",()=>{
  const player={...createCharacterData("居民","other",now),money:0,bank:1000,lastWorkAt:now-1,gymReadyAt:now+50,classroomReadyAt:now+60};
  const cards=[{id:7}],before=structuredClone(player);
  const p=projectSnapshotTrainingJobs(deps,player,now,today,cards,[lesson],[job,{...job,key:"other",previousJob:"前職"}]);
  assert.deepEqual(Object.keys(p),keys);
  assert.equal(p.workCooldownMs,WORK_COOLDOWN_MS-1);
  assert.equal(p.schoolRemainingToday,false);
  assert.equal(p.gymCooldownMs,50);assert.equal(p.classroomCooldownMs,60);
  assert.equal(p.classroomCreditCards,cards);
  assert.equal(p.trainingLessons[0].cashReason,"現金不足");assert.equal(p.trainingLessons[0].creditReason,null);assert.equal(p.trainingLessons[0].reason,null);
  assert.equal(p.trainingLessons[0].gains,lesson.gains);
  assert.equal(p.jobs[0].reason,null);assert.equal(p.jobs[1].reason,"需先精通：前職");
  assert.equal(p.jobs[0].requirements,job.requirements);
  assert.deepEqual(player,before);
  const noCard=projectSnapshotTrainingJobs(deps,player,now,today,[],[lesson],[job]);
  assert.equal(noCard.trainingLessons[0].creditReason,"沒有有效且屬於本人的原版信用卡");assert.equal(noCard.trainingLessons[0].reason,"現金不足");
  const done=projectSnapshotTrainingJobs(deps,{...player,lastSchoolDay:today,lastWorkAt:0,gymReadyAt:now-1,classroomReadyAt:undefined},now,today,cards,[lesson],[]);
  assert.equal(done.schoolRemainingToday,true);assert.equal(done.workCooldownMs,0);assert.equal(done.gymCooldownMs,0);assert.equal(done.classroomCooldownMs,0);
  assert.equal(done.trainingLessons[0].reason,"今日已經上過一堂課，請明天再來");
});

test("M62 主狀態工作訓練：原課程與職業評估次序、真函式及例外傳遞",()=>{
  const player=createCharacterData("居民","other",now),cards=[{id:7}],trace=[];
  const spy={WORK_COOLDOWN_MS,trainingAvailability:(...args)=>{assert.equal(args[0],player);assert.equal(args[2],now);assert.equal(args[3],today);trace.push([args[1].key,args[4]??"cash"]);return trainingAvailability(...args);},jobEligibility:(...args)=>{assert.equal(args[0],player);trace.push([args[1].key,"job"]);return jobEligibility(...args);}};
  const second={...lesson,key:"gym-1",type:"gym"};
  const p=projectSnapshotTrainingJobs(spy,player,now,today,cards,[lesson,second],[job]);
  assert.deepEqual(trace,[["school-1","cash"],["school-1","credit"],["gym-1","cash"],["gym-1","credit"],["legacy-2","job"]]);
  assert.deepEqual(p,projectSnapshotTrainingJobs(deps,player,now,today,cards,[lesson,second],[job]));
  const failure=new Error("原評估例外");let later=0;
  assert.throws(()=>projectSnapshotTrainingJobs({...deps,trainingAvailability:()=>{throw failure;},jobEligibility:()=>{later++;}},player,now,today,cards,[lesson],[job]),e=>e===failure);
  assert.equal(later,0);
});

test("M62 主狀態工作訓練：未建角色原空值與空清冊，不觸發規則",()=>{
  const never=()=>{throw Error("unexpected evaluation");};
  const cards=[];
  const p=projectSnapshotTrainingJobs({WORK_COOLDOWN_MS,trainingAvailability:never,jobEligibility:never},null,now,today,cards,[lesson],[job]);
  assert.deepEqual(p,{workCooldownMs:0,schoolRemainingToday:false,gymCooldownMs:0,classroomCooldownMs:0,classroomCreditCards:cards,trainingLessons:[],jobs:[]});
  assert.equal(p.classroomCreditCards,cards);
});
