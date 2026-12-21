const fail=(message,statusCode=409)=>{throw Object.assign(new Error(message),{statusCode});};
function assertIssueReady(incident,quote,revision,now=new Date()){
 if(incident.revision!==revision)fail('Quote changed; request a new quote');
 if(!incident.active||!incident.stillViolating||!incident.recheckedAt||!incident.correctionDeadline||new Date(incident.correctionDeadline)>now)fail('Recheck after correction deadline is required');
 if(new Date(incident.recheckedAt)<new Date(incident.correctionDeadline))fail('Recheck must be after deadline');
 if(!incident.sessionId)fail('A matched parking session is required; vehicle ownership registration is not required',409);
 if(!incident.evidenceImages?.length)fail('Photo evidence of this parking violation is required',400);
 if(now-new Date(incident.recheckedAt)>quote.evidenceMaxAgeMinutes*60000)fail('Recheck is stale');
 if(!(quote.deferred && quote.chargeType==='percentage' && Number.isInteger(quote.rateBasisPoints) && quote.rateBasisPoints>0 && quote.rateBasisPoints<=10000) && (!Number.isInteger(quote.amount)||quote.amount<10000))fail('Warning-only policy does not create a monetary charge');
}
module.exports={assertIssueReady};
