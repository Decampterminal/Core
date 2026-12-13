// Playwright normally permits skipped tests. The acceptance check requires
// at least 25 different cases and a clean result for each on its first run.
export default class AcceptanceReporter {
  onBegin(_config,suite) {
    this.tests=suite.allTests().filter(test=>test.tags.includes("@acceptance"));
  }

  onEnd(result) {
    if (result.status!=="passed") return;
    const passed=this.tests.filter(test=>test.expectedStatus==="passed" &&
      test.results.length===1 && test.results[0].status==="passed");
    const count=new Set(passed.map(test=>test.title)).size;
    if (count<25 || passed.length!==this.tests.length) {
      console.error(`Acceptance check failed. ${count} distinct tests passed out of ${this.tests.length} selected. At least 25 must run and all must pass.`);
      return {status:"failed"};
    }
    console.log(`Acceptance check passed. ${count} distinct UI and data tests passed.`);
  }
}
