import { createSlice } from "@reduxjs/toolkit";

const userSlice = createSlice({
    name: "user",
    initialState: {
        userData: null,
    },
    reducers: {
        setUserData: (state, action) => {
            state.userData = action.payload;
        },
        setCredits: (state, action) => {
            if (state.userData?.data) {
                state.userData.data.credits = action.payload;
            }
        },
        clearUserData: (state) => {
            state.userData = null;
        },
    },
});

export const { setUserData, setCredits, clearUserData } = userSlice.actions;

export default userSlice.reducer;

export const selectUserData = (state) => {
    return state.user.userData; 
}    
