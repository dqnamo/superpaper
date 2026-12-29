-- Where an approval sent its code, so that it can be remembered for that
-- address only. Older approvals have none and are asked for once more.
alter table oauth_grants add column redirect_uri text;
