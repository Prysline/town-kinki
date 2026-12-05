import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {listOtherTownResidents,projectResidentJob} from "../src/resident-projection.mjs";

test("M51 居民投影：同城、排除本人、原排序與50筆上限、只回傳名稱",()=>{
  const db=new DatabaseSync(":memory:");
  try{
    // Minimal isolated SQLite fixture; production schema is unchanged.
    db.exec("CREATE TABLE characters (user_id INTEGER NOT NULL UNIQUE, name TEXT NOT NULL UNIQUE, town_id INTEGER NOT NULL, money INTEGER NOT NULL)");
    const insert=db.prepare("INSERT INTO characters VALUES(?,?,?,?)");
    insert.run(1,"A-owner",2,12345);
    insert.run(2,"A-foreign",3,67890);
    for(let i=54;i>=0;i--)insert.run(i+10,"R"+String(i).padStart(2,"0"),2,i);
    const before=db.prepare("SELECT * FROM characters ORDER BY user_id").all();
    assert.deepEqual(listOtherTownResidents(db,2,1),Array.from({length:50},(_,i)=>"R"+String(i).padStart(2,"0")));
    assert.deepEqual(listOtherTownResidents(db,3,2),[]);
    assert.deepEqual(listOtherTownResidents(db,3,1),["A-foreign"]);
    assert.deepEqual(listOtherTownResidents(db,99,1),[]);
    assert.deepEqual(listOtherTownResidents(db,2,10),["A-owner",...Array.from({length:49},(_,i)=>"R"+String(i+1).padStart(2,"0"))]);
    assert.deepEqual(db.prepare("SELECT * FROM characters ORDER BY user_id").all(),before);
  }finally{db.close();}
});

test("M51 居民投影：職業摘要欄位順序、薪資週期餘數及無職業空值",()=>{
  const job={key:"legacy-2",name:"職業",salary:321,payEvery:5,privateField:"not projected"};
  const character={jobWorkCount:12,workProgress:99,money:100};
  const actual=projectResidentJob(job,character);
  const expected={key:"legacy-2",name:"職業",salary:321,payEvery:5,workProgress:2,worksUntilPayday:3};
  assert.deepEqual(actual,expected);
  assert.deepEqual(Object.keys(actual),Object.keys(expected));
  assert.deepEqual(projectResidentJob(job,{jobWorkCount:10}),{...expected,workProgress:0,worksUntilPayday:5});
  assert.equal(projectResidentJob(null,null),null);
  assert.equal(projectResidentJob(undefined,null),null);
  assert.deepEqual(character,{jobWorkCount:12,workProgress:99,money:100});
});
