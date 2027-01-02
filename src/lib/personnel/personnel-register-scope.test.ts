import {describe,expect,it} from "vitest";
import {registerFilters,registerInput,detailInput,exportInput,verifyRegister,verifyDetail,lastPage,type EmployeeRow} from "./personnel-register-scope";
import {personnelRegisterCsv} from "./personnel-register";
const id="10000000-0000-4000-8000-000000000001",assignmentId="10000000-0000-4000-8000-000000000002";
const employee:EmployeeRow={id,employeeNumber:"E-01",firstName:"Demo",lastName:"Person",status:"ACTIVE",hireDate:"2026-01-02",terminationDate:null,activeAssignmentCount:1,primaryAssignmentCount:1};
const filters=registerFilters.parse({status:"ACTIVE",assignment:"ASSIGNED",query:"E-01"});
const common={page:1,pageSize:50,observedAt:"2027-01-01T00:00:00.000Z",canManage:true,total:1};
const register={...common,filters,counts:{all:1,active:1,inactive:0,terminated:0},rows:[employee]};
const detail={...common,employee,view:"ACTIVE",historyCount:2,rows:[{id:assignmentId,employeeId:id,jobDescriptionId:assignmentId,jobCode:"J-01",jobTitle:"Demo job",assignedAt:"2026-02-01",endedAt:null,isPrimary:true}]};
describe("personnel register scope",()=>{
  it("bounds filters, pages, options and export",()=>{
    expect(registerInput.parse({query:"  A  ",page:"2"})).toEqual({...registerFilters.parse({query:"A"}),page:2});
    for(const page of ["0","01","1.5","100001","-1"])expect(registerInput.safeParse({page}).success).toBe(false);
    expect(registerInput.safeParse({organizationId:id}).success).toBe(false);
    expect(detailInput.safeParse({detailId:id,status:"ACTIVE"}).success).toBe(false);
    expect(exportInput.safeParse({reason:" "} ).success).toBe(false);
    expect(exportInput.safeParse({reason:"Review",page:2}).success).toBe(false);
    expect([0,50,51].map(lastPage)).toEqual([1,1,2]);
  });
  it("verifies exact filters and allows empty out-of-range recovery",()=>{
    expect(verifyRegister(register,filters,1,true)).toEqual(register);
    expect(verifyRegister({...register,page:2,rows:[]},filters,2,true).rows).toEqual([]);
  });
  it.each([{page:2},{total:2},{counts:{...register.counts,all:2}},{filters:{...filters,query:"X"}},{rows:[{...employee,userId:id}]},{rows:[{...employee,employeeNumber:"E-02"}]},{rows:[{...employee,activeAssignmentCount:0,primaryAssignmentCount:0}]},{rows:[{...employee,status:"TERMINATED"}]}])("rejects mismatched or excessive register data %j",override=>{
    expect(()=>verifyRegister({...register,...override},filters,1,true)).toThrow();
  });
  it("verifies exact employee and active or historical detail",()=>{
    expect(verifyDetail(detail,{detailId:id,page:1,view:"ACTIVE"},true)).toEqual(detail);
    expect(()=>verifyDetail(detail,{detailId:assignmentId,page:1,view:"ACTIVE"},true)).toThrow();
    expect(()=>verifyDetail({...detail,rows:[{...detail.rows[0],endedAt:"2026-02-02"}]},{detailId:id,page:1,view:"ACTIVE"},true)).toThrow();
    expect(()=>verifyDetail(detail,{detailId:id,page:1,view:"ACTIVE"},false)).toThrow();
    expect(()=>verifyRegister(register,filters,1,false)).toThrow();
  });
  it("exports formula-safe metadata without linked user identifiers",()=>{
    const csv=personnelRegisterCsv([{...employee,firstName:"=1+1"}],new Date("2027-01-01T00:00Z"));
    expect(csv).toContain("'=1+1");expect(csv).toContain("E-01");expect(csv).not.toContain(id);
  });
});
